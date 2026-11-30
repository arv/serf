import {batch} from 'solid-js';
import {
  audioFrame,
  play,
  playAt,
  setAudioHidden,
  setAudioPaused,
  setAudioView,
} from '../audio/audio';
import {Controls} from '../input/controls';
import {installMouseCapture} from '../input/mouseCapture';
import type {NetInfo, StructuralUpdate} from '../protocol/messages';
import {Arrows} from '../render/arrows';
import {loadGlbAssets, setSeatFigures} from '../render/assets';
import {Barrows} from '../render/barrows';
import {BuildingSync} from '../render/buildingSync';
import {Butterflies} from '../render/butterflies';
import {loadCharacterAssets, serfSole} from '../render/characters';
import {FogOfWar} from '../render/fogOfWar';
import {Footprints} from '../render/footprints';
import {FrameMeter} from '../render/frameMeter';
import {batteryFramePacer} from '../render/framePacer';
import {GhostPlacement} from '../render/ghost';
import {GrassField} from '../render/grassField';
import {HeightField} from '../render/heightField';
import {IceHoles} from '../render/iceHoles';
import {MarginMesh} from '../render/marginMesh';
import {Mist} from '../render/mist';
import {onCartModel} from '../render/models';
import {RallyFlag} from '../render/rallyFlag';
import {SelectedReach} from '../render/reachOutline';
import {GameRenderer} from '../render/renderer';
import {RoadDecal} from '../render/roadDecal';
import {ScatterMesh} from '../render/scatterMesh';
import {SceneSync} from '../render/sceneSync';
import {Seasons} from '../render/seasons';
import {SelectionFx} from '../render/selectionFx';
import {Sleds} from '../render/sleds';
import {TerrainMesh, spoilOf} from '../render/terrainMesh';
import {WaterMesh} from '../render/waterMesh';
import {tileCount} from '../shared/grid';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {MISSION_DEFS, MISSION_KEYS} from '../sim/defs/missions';
import * as GameEventKind from '../sim/gameEventKindEnum.ts';
import * as HeraldNote from '../sim/heraldNoteEnum.ts';
import * as MatchState from '../sim/matchStateEnum.ts';
import * as PlayerKind from '../sim/playerKindEnum.ts';
import {markMissionComplete} from '../ui/campaign';
import {mountHud} from '../ui/mount';
import {seatName} from '../ui/names';
import {
  myPlayerId,
  playersMeta,
  setMyPlayerId,
  setNetMode,
  setFogEnabled,
  setNetStatus,
  pushToast,
  pushChat,
  selectedBuilding,
  setAdminState,
  setDebugJobs,
  setFrameReading,
  setInvariantViolations,
  outcome,
  replayMode,
  setOutcome,
  setOutcomeReveal,
  setSimTick,
  setPlayersMeta,
  setSelectedBuilding,
  applySeat,
  viewSeat,
  viewerId,
  setReplayMode,
  setReplayOver,
  speed,
  setSpeed,
  fogEnabled,
  simTick,
  placing,
  setMission,
  briefingOpen,
  setBriefingOpen,
} from '../ui/store';
import {DamageAlerts} from './damageAlerts';
import {fatal, showFatal} from './fatalScreen';
import {stampName} from './fileStore';
import type {GameConfig} from './gameConfig';
import {GatherAlerts} from './gatherAlerts';
import {openWithRetry} from './glContext';
import {HiddenSync} from './hiddenSync';
import {WorldMirror} from './mirror';
import type {ReplayData} from './replay';
import {saveReplayFile, stageReplay} from './replayStore';
import {
  apiOrigin,
  uploadReplay,
  worthUploading,
  type ReplayEnding,
} from './replayUpload';
import {envelopeSave, unpackExplored} from './saveEnvelope';
import {deleteSaveFile, saveGameFile, saveGameNow} from './saveStore';
import type {Screen} from './screen';
import {holdServiceWorkerUpdates} from './serviceWorker';
import {WorkerSimHost} from './simHost';
import {stashGet, stashSet} from './stash';
import {createWakeLock, domWakeLockPort} from './wakeLock';

/**
 * The playing screen, and everything only it needs: three.js, the render
 * stack, the HUD, the input layer and the sim host.
 *
 * Split off main.ts so the app can be launched without it. It is by far the
 * heaviest screen — three.js alone is 168 kB gzipped, the HUD another 30 —
 * and the start menu in front of it needs none of that. main.ts imports
 * this module the moment a URL names a match, which is either the launch
 * URL itself (?seed=…, ?mission=…, a shared link) or the button that has
 * just been pressed; the editor, the field guide and the wardrobe already
 * arrive the same way.
 */

/**
 * How much of the browser's own account of a refusal is worth carrying into
 * the error card. Chrome's is a sentence and a driver string; the sentence
 * is the half that says anything.
 */
const GL_REASON_MAX = 160;

/**
 * How long the worker's terminate waits on an abandoned match's recording.
 *
 * It is one postMessage round trip — the worker serializes what it already
 * holds — so this is not a budget, it is the point at which a worker that
 * has not answered is taken to be one that will not. A hung reply would
 * otherwise leak a worker for every match walked out of.
 */
const QUIT_GRACE_MS = 2_000;
/** The camera's run to the monument that ended a match, and how close it
 * closes in: a three-tile plinth with its statue, and the ground round it
 * that says whose village this is. */
const MONUMENT_GLIDE_MS = 1_400;
const MONUMENT_VIEW = 14;
/** How long the outcome card stands back for it — the glide, and a few
 * seconds of the thing itself. */
const MONUMENT_HOLD_MS = 5_000;

/**
 * A blank canvas, in the place of one that has been asked and refused.
 *
 * Retrying on the same element is legal — a failed ask leaves no context
 * behind — but it is not clean: three.js probes a second time before it
 * throws (that is how it tells "your attributes" from "no context at all"),
 * and a probe that succeeds leaves a context on the canvas that every later
 * getContext is then answered with, attributes and all. A fresh element
 * costs nothing and cannot inherit any of that.
 */
function freshCanvas(old: HTMLCanvasElement): HTMLCanvasElement {
  const fresh = old.cloneNode(false) as HTMLCanvasElement;
  old.replaceWith(fresh);
  return fresh;
}

/**
 * Build the renderer, keeping whatever the browser said on the way past.
 *
 * three.js reports a refusal in its own words ("Error creating WebGL
 * context"), which say that it happened and nothing about why. The browser
 * is more forthcoming, but only to a `webglcontextcreationerror` listener
 * on the canvas — the one place the reason is ever spoken. This is the only
 * evidence anyone gets about a failure that happens on someone else's
 * phone, so it goes on the card with the rest.
 */
function openRenderer(canvas: HTMLCanvasElement): GameRenderer {
  let said = '';
  const note = (event: Event): void => {
    const status = (event as {statusMessage?: string}).statusMessage;
    if (status) said = status;
  };
  canvas.addEventListener('webglcontextcreationerror', note);
  try {
    return new GameRenderer(canvas);
  } catch (err) {
    if (said === '') throw err;
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`${message} ${said.slice(0, GL_REASON_MAX)}`);
  } finally {
    canvas.removeEventListener('webglcontextcreationerror', note);
  }
}

/**
 * The match itself: worker, renderer, HUD and the frame loop. Reached
 * either from a launch URL or from the council handing over in place, and
 * once at a time either way — everything below assumes it owns the canvas.
 *
 * Returns the screen handle that gives all of it back. What has to be
 * released by hand is exactly what would otherwise outlive the world: the
 * sim worker (its timers are unthrottled on purpose, so a forgotten one
 * keeps simulating behind the menu), the listeners on window and document,
 * the Solid root, and the WebGL context. The scene graph is not on that
 * list — its buffers live in the context, and die with it.
 */
export async function runMatch(
  config: GameConfig,
  opts: {
    loadData?: string;
    fogSeed?: string;
    net?: NetInfo;
    replay?: ReplayData;
  },
  key: string,
): Promise<Screen> {
  const {loadData, fogSeed, net, replay} = opts;
  /**
   * Where this match's recording goes, read now rather than when it is
   * sent. A quit uploads from the teardown, and the router has already
   * moved the address bar by the time the teardown runs — so asking the
   * URL at that point would read whatever screen the player left for, and
   * a match played against a ?relay= would file itself with the default
   * server instead.
   */
  const uploadOrigin = apiOrigin();
  // Run in reverse at teardown, so each entry can assume everything pushed
  // before it is still standing.
  const teardown: (() => void)[] = [];
  /**
   * Set before the first teardown step, and read by the handlers that
   * outlive their own removal. Taking a match apart is itself eventful —
   * releasing the WebGL context announces itself as context loss — and a
   * handler that answers those events is answering about a match that no
   * longer exists.
   */
  let over = false;
  /**
   * Asked for the recording of a match being walked out of, before a
   * single teardown step runs — see reportMatch below for why it has to
   * be first, and the worker's own teardown step for what waits on it.
   *
   * A field set later rather than a call in dispose(), because dispose()
   * is also the cleanup path for a match that never finished being built
   * (the renderer's catch calls it), and at that point there is no worker
   * to ask and nothing that was played.
   */
  let reportOnQuit: (() => void) | null = null;
  /** The recording round trip reportMatch started, for the worker's
   * teardown step to wait on; null when nothing was worth uploading, or
   * when the answer is already in hand. */
  let quitReport: Promise<void> | null = null;
  const screen: Screen = {
    key,
    dispose: () => {
      // Ahead of `over`, and ahead of everything below: the recording
      // lives in the worker, and every step after this is taking the
      // match apart around it.
      reportOnQuit?.();
      reportOnQuit = null;
      over = true;
      while (teardown.length > 0) {
        try {
          teardown.pop()!();
        } catch (err) {
          // One stubborn resource must not strand the rest — the next
          // screen is already on its way in.
          console.warn('[match] teardown step failed:', err);
        }
      }
    },
  };
  // From here on the page is a match, not a menu: a service worker that
  // finishes installing must not swap the shell out from under it.
  holdServiceWorkerUpdates();
  setMyPlayerId(config.myPlayerId);
  // ...and to begin with the HUD looks through that seat. A replay lets
  // the selection move it (ui/store.ts viewerId); a match never does.
  viewSeat(config.myPlayerId);
  setNetMode(net !== undefined);
  // Fog ON, whatever ?nofog said: the menu can walk into a networked
  // match in place, where the module-load flags and the last
  // resetMatchState still described a solo world. fogEnabled is a
  // standing signal, so the gate is applied to it here, at the one door
  // every networked match comes through.
  if (net !== undefined) setFogEnabled(true);
  setReplayMode(replay !== undefined);

  let canvas = document.getElementById('canvas') as HTMLCanvasElement;
  /**
   * Every listener this function registers, on one signal.
   *
   * Taking them off matters even for the ones on the canvas, which is
   * replaced below and might therefore look self-cleaning. It is not:
   * three.js keeps a match's GPU buffers in WeakMaps keyed by its own
   * module-level geometries, and those live as long as the page, so a
   * detached canvas stays reachable through them — with every closure
   * hanging off it, and through those the worker, the scene and the
   * megabytes behind them.
   */
  const off = new AbortController();
  teardown.push(() => off.abort());
  // A canvas hands out one WebGL context in its life and no more, so the
  // match after this one cannot have this element. Swapping it for a clean
  // copy also releases what the GPU is holding: every buffer, texture and
  // program this match uploaded belongs to the context that goes with it.
  teardown.push(() => canvas.replaceWith(canvas.cloneNode(false)));
  // The context comes first, before the world is built and the models are
  // fetched. Two reasons, both about the phone this fails on: asking while
  // the page is at its lightest is the ask most likely to be granted, and
  // when it is refused anyway, failing here costs nothing — no worker, no
  // map, nothing to tear down before the retries below.
  //
  // Android Chrome kills the GPU process under memory pressure, and for a
  // while afterwards a WebGL context simply isn't granted. A dead-end error
  // screen made that read as "the game is broken"; the process usually
  // comes back within a breath, so ask again on our own — three times over
  // the next few seconds (glContext.ts), which costs a wait rather than the
  // whole document — and leave the card, and one reload, for the refusal
  // that outlasts them.
  let renderer: GameRenderer;
  try {
    renderer = await openWithRetry(attempt => {
      // Every ask after the first gets a canvas of its own. A canvas that
      // has answered once — and three.js probes a second time on its way to
      // the error, so one that has refused usually has — is no longer blank,
      // and the attributes we asked for are settled on whatever it already
      // holds rather than on the context we want.
      if (attempt > 0) canvas = freshCanvas(canvas);
      return openRenderer(canvas);
    });
    teardown.push(() => renderer.dispose());
    stashSet('session', 'serf-gl-fails', null);
  } catch (err) {
    // Nothing here is built yet, but the little that is — the listeners
    // above, the canvas the last ask spoiled — belongs to a match that will
    // not exist, and no one else will take it off the page: a screen that
    // throws is never presented, so its dispose is never called.
    screen.dispose();
    const fails = Number(stashGet('session', 'serf-gl-fails') ?? '0') + 1;
    // The reload is only scheduled when the counter persisted: with storage
    // denied every attempt reads as the first, and the page would bounce
    // forever instead of settling on the card below.
    //
    // One reload, where there used to be two. It is the second line of
    // defence now — a fresh document is worth trying when the trouble is
    // this page's own footprint rather than the driver's — and the retries
    // above have already spent nearly three seconds per document. Two more
    // rounds of them put the card eight seconds further off, all of it in
    // front of a black screen, which is longer than anyone waits before
    // deciding the game is broken.
    const counted = stashSet('session', 'serf-gl-fails', String(fails));
    if (counted && fails <= 1) setTimeout(() => location.reload(), 1500);
    fatal(
      'The browser refused a WebGL context. This usually passes in a moment. ' +
        `(${err instanceof Error ? err.message : String(err)})`,
      {retry: true},
    );
  }

  // WebGL context loss. three.js prevents the default and resumes if the
  // browser restores the context — but when Android kills the GPU process
  // under memory pressure, restoration often never comes and the canvas
  // stays a white sad-face while the HUD (and the sim, in its worker)
  // carry on. Give restoration a grace window; failing that, save through
  // the same sessionStorage handoff the Load button uses and reload — the
  // player comes back into the same world. Multiplayer skips the save
  // (the server owns the world; the rejoin token survives the reload).
  //
  // Armed the moment the context exists, which is before the world is
  // built: generating a map is the heaviest thing this page does, and a
  // phone that loses the GPU while it happens must still find its way to
  // the reload rather than sit on a dead canvas.
  let restoreTimer: ReturnType<typeof setTimeout> | undefined;
  // Assigned once the world is up, further down. Until then a loss has
  // nothing worth keeping and the reload is the whole recovery.
  let rescue: (() => Promise<string>) | undefined;
  canvas.addEventListener(
    'webglcontextlost',
    () => {
      // Not while the match is being taken down. Giving the context back is
      // how a match ends now, and three's dispose() does it by *losing* the
      // context — so this fires on the way out, every time. Unguarded it
      // armed the recovery: four seconds after quitting to the menu, the
      // page would save a world nobody was playing and reload itself.
      if (over) return;
      restoreTimer = setTimeout(() => {
        if (net || !rescue) {
          location.reload();
          return;
        }
        // The save is a file now, so what crosses the reload is its
        // name — sessionStorage holds a handful of characters rather
        // than a whole world, which a big village had outgrown. A write
        // that fails leaves nothing stashed and the reload is the whole
        // recovery, exactly as it is for multiplayer.
        void rescue()
          .then(data => saveGameNow(data))
          .then(name => {
            if (name !== null) stashSet('session', 'serf-load-pending', name);
          })
          .finally(() => location.reload());
      }, 4000);
    },
    {signal: off.signal},
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => clearTimeout(restoreTimer),
    {
      signal: off.signal,
    },
  );
  // A match ending on its own terms must not leave a reload armed behind it.
  teardown.push(() => clearTimeout(restoreTimer));

  // Single player owns a World in a worker; multiplayer owns a socket and
  // renders what the server sends. Both speak the same worker protocol, so
  // nothing below this line knows the difference.
  const host = new WorkerSimHost(net ? 'net' : 'sim');
  teardown.push(() => {
    // Ordinarily the worker goes now, with everything else. The one
    // exception is a match being walked out of, where dispose() has just
    // asked it for the recording (reportMatch below) and terminating here
    // would kill the answer on its way back. So the terminate waits on
    // that one postMessage round trip — and on nothing longer: a worker
    // that never answers is one that cannot, and the grace below is what
    // stops a hung reply leaking a worker per abandoned match.
    //
    // Everything else on this screen is already gone by the time the
    // wait begins; what is left ticking is a sim nobody can see, which
    // the pause makes cheap.
    const pending = quitReport;
    quitReport = null;
    if (pending === null) {
      host.dispose();
      return;
    }
    host.setSpeed(0);
    const grace = new Promise(resolve => setTimeout(resolve, QUIT_GRACE_MS));
    void Promise.race([pending, grace]).then(() => host.dispose());
  });
  // Switching apps (or the screen going dark) freezes the solo sim: the
  // worker's timers are deliberately unthrottled, so without this a
  // backgrounded phone keeps simulating — and draining — a valley nobody
  // is watching. The net worker can't pause a shared world, but it goes
  // quiet the same way: the relay stops streaming to a hidden seat and
  // catches it up on return. Sent through the host so this line, too,
  // needn't know which. HiddenSync rather than the raw event, because the
  // return-to-visible event is the one mobile browsers sometimes drop —
  // and a dropped return left the sim frozen under a live screen until
  // the player minimized and came back a second time. The frame loop
  // below reports its rAF ticks to the sync, whose gap watchdog wakes the
  // workers even when the event never arrives.
  const hidden = new HiddenSync(document.hidden);
  hidden.add(h => host.setHidden(h));
  // Audio holds its breath with the sim: a suspended AudioContext is what
  // lets the device's audio hardware sleep — the same battery argument as
  // the worker freeze above, one line down. Inherits the gap watchdog too.
  hidden.add(h => setAudioHidden(h));
  // The other direction, and the reason it hangs off the same signal: a
  // match is watched more than it is touched — a bread chain laid and then
  // observed is minutes of no input at all — so the screen is asked to
  // stay awake while one is up. Only a visible page may hold that lock and
  // the browser takes it back at every hide, so the ask has to ride the
  // return to visible, which is precisely what this sync is (see
  // app/wakeLock.ts). Held for the match and released with it: the menu
  // this quits to is a page to read and leave, not a screen to defend.
  const wake = createWakeLock(domWakeLockPort());
  teardown.push(() => wake.dispose());
  hidden.add(h => wake.setHidden(h));
  document.addEventListener(
    'visibilitychange',
    () => hidden.set(document.hidden),
    {
      signal: off.signal,
    },
  );
  // Character/building GLBs load while the world is prepared; if they fail,
  // the renderer falls back to the procedural models.
  const [init] = await Promise.all([
    host.start(config, loadData, net, replay),
    loadCharacterAssets(),
    loadGlbAssets(),
  ]);
  // Dev-only handles for console debugging (scene graph + the SAB reader,
  // which is where render-vs-sim questions get settled).
  if (import.meta.env.DEV) {
    Object.assign(window as unknown as Record<string, unknown>, {
      __scene: renderer.scene,
      __reader: init.reader,
    });
  }

  const mirror = new WorldMirror(init.map, init.buildings);
  if (import.meta.env.DEV) {
    Object.assign(window as unknown as Record<string, unknown>, {
      __mirror: mirror,
    });
  }
  // The init frame is where this side learns the world's actual size: fog
  // band, shadow box and camera bounds all resize to it before any content
  // is added to the scene.
  renderer.setWorldExtent(init.map.play, init.map.size);
  const heights = new HeightField(init.map.height, init.map.size);
  // The terrain paints spoil around the quarry and the mines, and only the
  // mirror knows which building an id in map.buildingAt is.
  const terrain = new TerrainMesh(init.map, heights, id =>
    spoilOf(mirror.buildings.get(id)?.type),
  );
  renderer.scene.add(terrain.group);
  const roads = new RoadDecal(init.map, heights);
  renderer.scene.add(roads.mesh);
  const scatter = new ScatterMesh(init.map, heights);
  renderer.scene.add(scatter.group);
  if (import.meta.env.DEV) {
    // Ground-paint experiments: poke __mirror.map.pathLevel, then
    // __terrain.repaintAll() and __roads.rebuild(__mirror.map).
    // Shake experiments without a woodcutter: __scatter.chop(x, z) at a
    // wooded tile is exactly the call the chop cue makes.
    Object.assign(window as unknown as Record<string, unknown>, {
      __terrain: terrain,
      __roads: roads,
      __scatter: scatter,
    });
  }
  const grass = new GrassField(init.map, heights);
  renderer.scene.add(grass.mesh);
  const water = new WaterMesh(init.map);
  renderer.scene.add(water.mesh);
  const seasons = new Seasons(renderer, water);
  // Pushed before the fog's so that, the list running in reverse, it runs
  // after: see Seasons#dispose for why the order matters.
  teardown.push(() => seasons.dispose());
  // The scenery ring past the play square: the same map tiles, drawn
  // coarse — ranges keep ranging, forests keep rolling, the sea stays
  // open, under the same water plane and fog band.
  const marginMesh = new MarginMesh(init.map, heights);
  renderer.scene.add(marginMesh.mesh);
  const mist = new Mist(init.map);
  renderer.scene.add(mist.group);
  // Ambient life over the meadows — pure scenery, no sim contact.
  const butterflies = new Butterflies(init.map, heights);
  renderer.scene.add(butterflies.mesh);
  // Fading bootprints where people walk. Handed the mirror's map view —
  // the same live pathLevel grid the grass watches — so prints keep off
  // the trails as they wear in; the print itself is the serf's own boot,
  // lifted off the character model (loaded just above). A networked world
  // runs on while this page hides, so there the print clock counts real
  // time; solo, hiding freezes the sim worker and the prints hold with it.
  const footprints = new Footprints(
    init.reader,
    mirror.map,
    heights,
    serfSole(),
    net !== undefined,
  );
  renderer.scene.add(footprints.mesh);

  const buildingSync = new BuildingSync(renderer.scene, heights);
  buildingSync.setMap(mirror.map);
  // Presentation cues flow render -> audio, injected like the fog: the
  // sync knows when and where, the audio layer knows whether and how loud.
  buildingSync.onCue = (cue, x, z) => playAt(cue, x, z);
  // Whose likeness each seat raises is module state in the renderer, and it
  // outlives a match: the roster that fills it arrives on the first frame,
  // which is after the line below has already put this match's buildings —
  // monuments included, on a resync or a loaded save — on the board. Left
  // alone, a second match would raise its first monuments wearing the
  // previous match's deal. Clearing here means they start on the serf and
  // are rebuilt the moment the real roster lands.
  setSeatFigures([]);
  buildingSync.update(init.buildings);

  const sync = new SceneSync(renderer.scene, init.reader, heights);
  const sleds = new Sleds(renderer.scene, heights, sync);
  teardown.push(() => sleds.dispose());
  const barrows = new Barrows(renderer.scene, heights, sync);
  teardown.push(() => barrows.dispose());
  // The fishermen's holes in a frozen lake: where the ice is is the water
  // mesh's to say, and the sync walks each man out to cut his.
  const iceHoles = new IceHoles(renderer.scene, heights, water);
  sync.setIceHoles(iceHoles);
  teardown.push(() => iceHoles.dispose());
  sync.onCue = (cue, x, z, delaySec) => {
    playAt(cue, x, z, 1, delaySec);
    // The axe that files the sound also moves the tree. Riding the one
    // cue — same instant, same lead — is what keeps the shudder on the
    // bite: the animation's measured impact phase already places this
    // call, so the sound and the shake cannot drift from the swing or
    // from each other.
    if (cue === 'chop') scatter.chop(x, z, delaySec);
  };
  // Arrows fly render -> render: the sync says when a bow looses and at
  // what, the arrows layer owns the flight. Same injection shape as the
  // cues above.
  const arrows = new Arrows(renderer.scene, heights);
  sync.onArrow = (fx, fz, tx, tz) => arrows.spawn(fx, fz, tx, tz);
  // The tower roof's volleys land through the same layer. The tower's
  // actual target never reaches the client, so composition here closes
  // the loop: buildingSync says who loosed (and from what roof height),
  // the unit sync's latest publish says who is in reach to shoot at, and
  // a roof with nobody in range looses nothing this cycle.
  const volleyAt = {x: 0, y: 0};
  buildingSync.onVolley = (x, y, z, owner, range, levied) => {
    if (!sync.nearestEnemyInto(x, z, owner, range, volleyAt)) return;
    if (levied) arrows.spawnStone(x, z, volleyAt.x, volleyAt.y, y);
    else arrows.spawn(x, z, volleyAt.x, volleyAt.y, y);
  };
  // Where the well cranks are (drawing serfs stand beside them, hand
  // IK-glued to the grip), where the fishery piers run (fishermen walk
  // out and cast off the end), and where the farm fields lie (farmers
  // mow their rows). What each building is as an occluder is NOT here:
  // that answer moves with the fog and with a rising site, not only with
  // the roster, so the frame loop reads it live (occluderBoxes).
  const feedWells = (): void => {
    const piers = buildingSync.fisheryPiers();
    sync.setWells(buildingSync.wellCranks());
    sync.setPiers(piers);
    iceHoles.setPiers(piers);
    sync.setFields(buildingSync.farmFields());
  };
  feedWells();
  // A replay keeps every seat's memory, not just the recorded seat's: the
  // HUD there can turn to any of them (ui/store.ts viewerId), and a seat
  // whose scouting was never followed would light up as if it had been
  // born the moment it was looked at. A match keeps one — nothing there
  // moves the view off this client's own seat.
  const fog = new FogOfWar(
    config.myPlayerId,
    init.map,
    replay ? config.players.map((_, i) => i) : undefined,
  );
  // Ahead of everything else at teardown: the materials it patched are
  // cached for the whole document, so they outlive this match and meet the
  // next one.
  teardown.push(() => fog.dispose());
  mist.setFog(fog);
  // The fog's memory across sessions: multiplayer seats get the server's
  // authoritative explored grid; a loaded solo game gets the one its save
  // carried. Never both — solo has no server, multiplayer has no save.
  if (init.explored) {
    fog.seedExplored(init.explored);
  } else if (fogSeed) {
    const seed = unpackExplored(fogSeed, tileCount(init.map.size));
    if (seed) fog.seedExplored(seed);
  }
  // What the shelf will say about this village, kept live from the
  // worker's frames rather than read off the config: a save loaded from
  // the shelf boots on ?load=<name>, whose URL names neither mission nor
  // seats, and the world is the only thing that still remembers. Seeded
  // from the config so a save written before the first frame lands still
  // says so.
  let missionNow = config.mission;
  let opponentsNow = config.players.filter(
    p => p.kind === PlayerKind.ai,
  ).length;
  // One save string for every writer — the menu button and the GPU-crash
  // handoff alike: the world from the worker, the fog's memory from here,
  // and the head of metadata above so the shelf can tell one village from
  // another without opening any of them.
  const saveGame = async (): Promise<string> =>
    envelopeSave(await host.requestSave(), fog.exportExplored(), {
      ...(missionNow !== undefined ? {mission: MISSION_KEYS[missionNow]} : {}),
      ...(opponentsNow > 0 ? {opponents: opponentsNow} : {}),
    });
  // Not while watching a replay: a GPU-loss reload comes back on the same
  // ?replay= URL and restarts playback — there is no world of ours to keep.
  if (!replay) rescue = saveGame;
  // The dev loop's save. Every edit to a module without an HMR boundary —
  // which is every sim and render module — has Vite reload the page, and
  // a reload restarts the match from its URL: ten minutes of play to a
  // festival, gone for a one-line change to the aura under a knight. So a
  // dev build keeps a rolling save named `hot`, rewritten every ten
  // seconds while a solo match runs, and `?load=hot` on the URL is a
  // match that survives its own hot reloads. Dev only (`import.meta.hot`
  // is undefined in a production bundle), solo only (a networked world
  // is the server's), never a replay. Delete-then-write rather than a
  // write over the old copy, because the store suffixes a taken name; a
  // reload inside that window fails to load, which is a rare dev-only
  // stumble against a permanent "(2)" through "(9)" shelf.
  if (import.meta.hot && !replay && !net) {
    let writing = false;
    const timer = setInterval(() => {
      if (writing || over) return;
      writing = true;
      void saveGame()
        .then(async data => {
          await deleteSaveFile('hot');
          await saveGameFile('hot', data);
        })
        .catch(() => undefined)
        .finally(() => {
          writing = false;
        });
    }, 10_000);
    teardown.push(() => clearInterval(timer));
  }
  const damageAlerts = new DamageAlerts({
    scene: renderer.scene,
    heights,
    camera: renderer.rig.camera,
    canvas,
  });
  // Its haze layer is a child of document.body, so nothing else takes it
  // down: not the canvas swap, not the HUD's Solid root.
  teardown.push(() => damageAlerts.dispose());
  // Ground running out from under a gatherer, watched off the roster the
  // frame below applies. Nothing to dispose: it holds numbers, not scene
  // objects or DOM.
  const gatherAlerts = new GatherAlerts({toast: pushToast});
  // Whether the frame loop keeps feeding the outlines their occluders.
  // Only __xray (DEV, just below) ever turns it off.
  let xrayOutlines = true;
  if (import.meta.env.DEV) {
    // Console handles for forensics and screenshot tooling: the fog for
    // visibility checks, the rig and heights for scripted camera jumps and
    // world->screen math, the two syncs for poking at what is drawn, and
    // __xray.off()/.on() for a before/after of the outlines. That last one
    // is the flag above rather than a setOccluders([]) from the console,
    // because the frame loop reads the boxes live and would put them
    // straight back on the next frame. (The wardrobe has its own pair.)
    Object.assign(window as unknown as Record<string, unknown>, {
      __fog: fog,
      __seasons: seasons,
      __host: host,
      __sleds: sleds,
      __barrows: barrows,
      __iceHoles: iceHoles,
      __sync: sync,
      __buildings: buildingSync,
      __xray: {
        off: () => {
          xrayOutlines = false;
          sync.setOccluders([]);
        },
        on: () => {
          xrayOutlines = true;
        },
      },
      __renderer: renderer,
      __rig: renderer.rig,
      __heights: heights,
      __damageAlerts: damageAlerts,
    });
  }
  sync.setFog(fog);
  buildingSync.setFog(fog);
  footprints.setFog(fog);
  // Which buildings this seat can see is decided inside BuildingSync's own
  // pass, and it needs the fog to decide it — so the pass above ran while
  // every root in the valley was still visible, unexplored enemy walls
  // included. Run it again now that the fog is installed, rather than
  // leaving the first frames drawn against a roster nobody has scouted.
  buildingSync.update(init.buildings);
  // Latest building roster, for the fog's sight sources.
  let roster = init.buildings;
  // The carts' models load after the first roster is drawn: park them
  // again as the real thing once they are here (models.ts onCartModel).
  teardown.push(onCartModel(() => buildingSync.update(roster)));

  // Open on your own keep, not the map's middle. Solo they coincide, but a
  // multiplayer start sits on a ring — the first thing a player sees must
  // be their storehouse, not the bandits' hill.
  const home = init.buildings.find(
    b => b.type === BuildingTypeId.storehouse && b.owner === config.myPlayerId,
  );
  if (home) renderer.rig.focusOn(home.x + home.w / 2, home.y + home.h / 2);

  const selectionFx = new SelectionFx(renderer.scene, heights);
  const ghost = new GhostPlacement(
    renderer.scene,
    heights,
    mirror.map,
    () => buildingSync.pierLines(),
    config.myPlayerId,
  );
  const selectedReach = new SelectedReach(renderer.scene, heights);
  const rallyFlag = new RallyFlag(renderer.scene, heights);
  const controls = new Controls(
    canvas,
    renderer.rig.camera,
    sync,
    host,
    mirror,
    ghost,
    heights,
    renderer.rig,
  );
  teardown.push(() => controls.dispose());
  // The pointer belongs to the match while the match owns the screen: the
  // lock is taken when full screen is, and the menu bar stops reaching into
  // the top of the map. A no-op wherever there is no fine pointer or no
  // lock to take, and torn down with the rest of the input so no lock
  // outlives the world it was steering.
  teardown.push(installMouseCapture());
  // Picking asks the renderer how tall each building is drawn, so a click
  // on a keep's towers selects the keep instead of reading through it.
  controls.setBuildingHeights(buildingSync);
  // Placement consults the fog: unscouted ground is not buildable, which is
  // what stops the build ghost being used to probe the dark.
  controls.setFog(fog);

  // A fresh mission opens on its briefing card over a still valley; the
  // card's Begin button starts the clock. A loaded mission save skips the
  // ceremony — the player has read it before. The mission signal is seeded
  // from the config rather than awaited from the worker: the match is about
  // to be paused, so the next structural frame may be a Begin-press away.
  // Seeded before onStructural registers — real frames (latch bits and all)
  // replay at registration and must win over this all-false stand-in.
  // A replayed mission skips the ceremony too: the briefing's pause is an
  // invitation to read before playing, and nobody is playing.
  if (config.mission && loadData === undefined && !replay) {
    setMission({
      id: config.mission,
      done: MISSION_DEFS[config.mission].objectives.map(() => false),
    });
    setBriefingOpen(true);
    setSpeed(0);
    host.setSpeed(0);
  }

  // Playback pauses itself at the recording's end; tell the HUD both halves
  // of that (the pause, and why) so it can show the replay-over card.
  host.onReplayEnded(() => {
    setSpeed(0);
    setReplayOver(true);
  });

  host.onNetStatus(status => setNetStatus(status));
  // A line said at the table, our own among them. Named the way the seat
  // chip names seats — "You" for this client, the numbered seat for a
  // rival — so the speaker of a line and the owner of a village on the
  // cards are one vocabulary.
  host.onChat((playerId, text) => {
    pushChat(
      playerId === myPlayerId() ? 'You' : seatName(playerId, playersMeta()),
      text,
    );
  });
  // The sim stopped being able to describe the world. The map goes on
  // moving — the unit positions ride a different channel, and that one is
  // still being written — so without this the player is left reading a HUD
  // that has silently stopped changing: a building card that will not
  // update or close, a goods strip frozen mid-match, buttons whose state
  // never moves however often they are pressed. Say it plainly instead,
  // and offer the way out, because there is no recovering the frame that
  // failed: the roster is only ever posted when it changes, so nothing
  // will ever re-send what was missed.
  host.onFatal(message => {
    // Both halves of the pause, the way the briefing's does it above: the
    // store's setter is the HUD's gear face and nothing more, so on its
    // own it would leave the worker ticking a world nobody will ever be
    // shown again — burning a phone's battery behind a card that says the
    // village has stopped, and carrying the sim further from the last
    // frame the player actually saw. (Playback's pause needs no second
    // half: there the worker stops itself at the log's end.)
    //
    // The worker's half goes first, and alone, because it is the half that
    // cannot fail: a post to the worker, with no HUD in it. Everything
    // after this line is drawn, and drawing is the part that may be broken
    // at the moment a failure is being reported — see reportFailure.
    host.setSpeed(0);
    reportFailure(
      `The simulation stopped: ${message}. The village on screen is no ` +
        'longer being updated, so what you are looking at is the last frame ' +
        'that arrived.',
    );
  });
  /**
   * Put the failure on screen and take the HUD's gear off the throttle,
   * and never throw doing it.
   *
   * Both callers reach here from a failure whose cause may be the HUD
   * itself, and both have already stopped the worker by the one channel
   * that has no HUD in it. What is left is drawing, and drawing is what
   * may be broken: showFatal reaches for the page's #fatal element, and
   * the gear is a signal write — the same kind of write that threw. If
   * reporting the failure threw, it would take the report with it and,
   * from the structural handler's catch, escape the guard whose whole job
   * is to be the last stop.
   *
   * A try each, rather than one around both. They are two independent
   * best-efforts and neither is worth the other: a page missing #fatal
   * would otherwise leave the gear reading 3× over a village that has
   * stopped, and a HUD too broken to take the write would leave the card
   * off a page that could have shown it. The card goes first because it
   * is the half that says anything — raw DOM, built that way precisely
   * for the moment Solid is what failed.
   */
  function reportFailure(message: string): void {
    try {
      showFatal(message, {menu: true, title: 'The village has stopped'});
    } catch (err) {
      console.error('[match] could not put up the failure card', err);
    }
    try {
      setSpeed(0);
    } catch (err) {
      console.error('[match] could not take the gear off the throttle', err);
    }
  }
  /**
   * Whether this match has already been handed up to the server. The
   * "over" outcome rides every structural frame after the last blow, so
   * without a latch the end card would upload the same recording twenty
   * times a second — and a match decided and then quit out of would file
   * itself twice, once under each ending.
   *
   * Declared above onStructural, not beside reportMatch: registering the
   * callback replays every frame that arrived before it (simHost's
   * pendingStructural), and applyStructural touches both of these — a
   * `let` still in its dead zone would throw out of the very first frame.
   */
  let reported = false;

  /** The tick the last structural frame carried: how far the match got,
   * which is the one thing a quit needs to know about it. */
  let lastTick = 0;

  /**
   * A monument decided the match: say so, and go and look at it.
   *
   * It ends the match with nothing else on the board changed — a beaten
   * seat still has its castle and its army, and may never have laid eyes
   * on the thing — so the bare outcome card explains nothing. The fog is
   * already off for a decided match (the loop below), which is what makes
   * the stone there to look at.
   *
   * A recording is told and not taken: playback's camera belongs to
   * whoever is watching, and it has no outcome card to hold back.
   *
   * Above onStructural for the reason `reported` is: the frames replayed
   * at registration can carry the game-over, and the timer below must be
   * out of its dead zone by then.
   */
  let revealTimer: ReturnType<typeof setTimeout> | undefined;
  teardown.push(() => clearTimeout(revealTimer));
  function showMonument(winner: number, at: {x: number; y: number}): void {
    pushToast(
      winner === viewerId()
        ? 'Your Monument is finished!'
        : `${seatName(winner, playersMeta())} has finished a Monument!`,
      at,
    );
    if (replayMode()) return;
    renderer.rig.glideTo(at.x, at.y, MONUMENT_GLIDE_MS, MONUMENT_VIEW);
    setOutcomeReveal(true);
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => setOutcomeReveal(false), MONUMENT_HOLD_MS);
  }

  // Every structural frame the screen takes in — and the one place a throw
  // out of one can be caught.
  //
  // The worker's half of this promise is already kept (postStructural guards
  // itself and reports a frame it could not draw up), and this is the other
  // half: the frame arrives fine and the SCREEN cannot take it. The signal
  // writes below are not the inert assignments they look like — each one
  // flushes Solid's queue, so anything the HUD draws can throw through them,
  // and what escapes here is lost for the rest of the match. A section is
  // posted only when it changed, so the frame is never re-sent; and Solid
  // leaves the computations still queued behind the throw marked stale,
  // which is the one state a signal write will not queue again. That is the
  // bug this guard is here for, reported three times as the same thing: a
  // panel that keeps its buttons, follows nothing, and says nothing is
  // wrong.
  /** One card is enough: a screen that fails once fails every frame. */
  let screenBroken = false;
  host.onStructural(msg => {
    // Nothing that arrives after dispose() has begun belongs to a screen
    // that still exists. The worker outlives the teardown by design now —
    // an abandoned match is asked for its recording first and the
    // terminate waits on the reply — and a networked worker cannot even
    // be paused (netWorker ignores setSpeed, since a shared world runs at
    // one rate whoever looks away), so frames really do keep arriving
    // through that window. By then the HUD is unmounted and the renderer
    // has given its context back, so applying one would write into a
    // screen that is gone, and the guard below would draw its failure
    // card over whatever screen came next.
    if (over) return;
    try {
      applyStructural(msg);
    } catch (err) {
      // Every frame, to the console — a screen failing in a loop is worth
      // seeing all of. Once, to the player: a card over the village saying
      // the picture has stopped following it beats a HUD that lies quietly.
      console.error(
        '[match] the screen could not take a structural frame',
        err,
      );
      if (screenBroken) return;
      screenBroken = true;
      // The same pause the worker's fatal takes, for the same reason: a
      // village ticking on behind a screen that stopped is a battery
      // burning to carry the world further from the last frame anyone saw.
      // The worker first and by itself — a post cannot throw, and the
      // report that follows can, being drawn by the very HUD that just
      // failed. Ordered the other way round, a second throw here would
      // leave the sim running and escape this catch, which is the one
      // thing this guard may never do.
      host.setSpeed(0);
      reportFailure(
        `The screen stopped following the village: ${
          err instanceof Error ? err.message : String(err)
        }. What you are looking at is the last frame that got through.`,
      );
    }
  });

  /**
   * Hand the match to the server, quietly.
   *
   * Nothing here is told to the player and nothing here can fail loudly —
   * see app/replayUpload.ts for why the whole path is silent. Never for a
   * replay being watched: that recording is already on the shelf it came
   * from, and re-uploading it would fill the server with copies of the
   * games it already has.
   *
   * Both endings come through here. A decided match reports from the
   * structural frame that says so, with the page still open behind the
   * end card; an abandoned one reports from dispose(), which is the last
   * moment the worker still holds the log. A match quit after it was
   * decided is already filed, and the latch is what keeps it to one row.
   *
   * What it leaves behind in quitReport is the WORKER's half alone — the
   * round trip that fetches the log — and not the upload that follows it.
   * Those are the two things a teardown has to tell apart: the worker
   * cannot be terminated until the log is in hand, and the upload does
   * not need the worker at all once it is, so holding the sim open for
   * the length of a POST would be paying for nothing.
   *
   * Left behind for BOTH endings, not just the quit that asks from
   * dispose(): a decided match asks from the end card, and the player may
   * take the menu before the round trip answers — terminating the worker
   * under an unanswered request loses the recording silently.
   *
   * Networked matches upload from every seat that saw the end, so a
   * four-player game arrives as four recordings of the same match, each
   * through its own fog. That is the honest record — a seat's replay is
   * only what that seat could see — and the shelf makes no attempt to
   * fold them back together: the seed and the tick count are what say two
   * rows were the same game. A networked match quit before the end files
   * nothing at all: the relay will not hand out a live room's log, since
   * it is a full-information view of a fogged world, and that rule is
   * worth more than the recording.
   */
  function reportMatch(ending: ReplayEnding): void {
    if (reported || replay) return;
    // Asked and answered before it is asked: the relay refuses a live
    // room's log, so a quit networked match would spend a round trip —
    // and hold its socket open through the teardown — to be told nothing.
    if (ending === 'abandoned' && net) return;
    // What counts as worth filing is upload policy, not this screen's
    // business — see worthUploading. All this knows is how far it got.
    if (!worthUploading(ending, lastTick)) return;
    reported = true;
    const recording = host.requestReplay(fogSeed);
    void recording
      .then(data =>
        uploadReplay(data, {
          source: net ? 'net' : 'solo',
          ending,
          origin: uploadOrigin,
        }),
      )
      .catch(() => undefined);
    quitReport = recording.then(
      () => undefined,
      () => undefined,
    );
  }

  // Armed now that there is a worker to ask and a tick count to judge by.
  // Everything before this point in the build is a match nobody played.
  reportOnQuit = () => {
    reportMatch('abandoned');
  };

  function applyStructural(msg: StructuralUpdate): void {
    // A reconnect resync carries the seat's ever-seen grid afresh.
    if (msg.explored) fog.seedExplored(msg.explored);
    // HUD state first, scene sync second: the render sync below is the
    // likelier of the two to throw, and when it does the damage must stay
    // on the canvas rather than taking the panels with it. With the old
    // order an exception there froze stock, outcome and the selection
    // panel for the rest of the match while the sim ran on.
    //
    // Likelier, not the only one — the note here used to say these writes
    // could not throw at all, and the frozen building card is what that
    // cost. A signal write flushes Solid's queue, so it carries out
    // whatever the HUD does with the new value, and any of that can throw
    // back through the setter. Hence the guard at the registration above:
    // the order is a matter of how much a bad frame costs, never of one
    // half being safe.
    // Rosters are optional: a frame that carries only map news leaves the
    // HUD's signals (and their subscribers) untouched.
    setSimTick(msg.tick);
    // Beside the HUD's own copy, and for a different reader: this one is
    // what a quit consults to decide whether the match got far enough to
    // be worth filing (reportMatch).
    lastTick = msg.tick;
    if (msg.players) {
      // The readouts are the VIEWED seat's, which is this client's own in
      // a match and whichever seat the pointer last picked in a replay.
      // One batch with the roster: the seat chip reads playersMeta and
      // the strip reads the readouts, and the two must not disagree for
      // an update pass between the writes.
      // Whose likeness each seat's monument wears travels with the deal,
      // so the renderer learns it from the same roster the HUD names seats
      // from. Monuments already on the board were built before this was
      // known — a loaded save or a resync puts them there — so they are
      // dropped and rebuilt with the right face on the next update.
      setSeatFigures(msg.players);
      buildingSync.forgetMonuments();
      batch(() => {
        setPlayersMeta(msg.players!);
        const seat = msg.players![viewerId()];
        if (seat) applySeat(seat);
      });
      opponentsNow = msg.players.filter(p => p.kind === PlayerKind.ai).length;
    }
    if (msg.jobs) setDebugJobs(msg.jobs);
    setInvariantViolations(msg.invariantViolations);
    // A monument's ending is shown before the outcome lands. Armed after
    // it, the end card the reveal holds back would mount for the one flush
    // in between, which is long enough for the Hud's card effect to shut
    // an open menu.
    const monumentAt =
      msg.outcome.state === MatchState.over ? msg.outcome.monument : undefined;
    if (monumentAt) {
      for (const e of msg.events) {
        if (e.kind === GameEventKind.gameOver && e.winner !== null)
          showMonument(e.winner, monumentAt);
      }
    }
    setOutcome(msg.outcome);
    // A decided match is a played match, and a played match is worth
    // recording somewhere the author can see it. Latched, so the frames
    // that keep saying "over" while the end card sits there upload once.
    if (msg.outcome.state === MatchState.over) reportMatch('decided');
    setAdminState(msg.admin);
    // The worker, not the URL, says which mission this is: a loaded save
    // reboots on ?seed=…, but the world remembers. Synced both ways — a
    // frame without a mission block clears the signal (and any briefing),
    // so no mission UI can outlive its world.
    setMission(msg.mission ?? null);
    missionNow = msg.mission?.id;
    if (msg.mission) {
      // Finishing writes the profile. Idempotent, so every structural frame
      // after the win may say it again.
      if (
        msg.outcome.state === MatchState.over &&
        msg.outcome.winner === myPlayerId()
      ) {
        markMissionComplete(msg.mission.id);
      }
    } else if (briefingOpen()) {
      setBriefingOpen(false);
    }
    // Addressed events reach the screen for the VIEWED seat, not the
    // played one: the two are the same seat in a match, and in a replay
    // the horn, the herald and the damage haze belong to whoever the HUD
    // is showing through — a raid on the Warlord is his news while you
    // are watching his village, and yours is not. The mission latch above
    // stays on myPlayerId: what the profile records is what YOU did.
    //
    // A finished match or a fallen seat leaves a spectator, and a spectator
    // is not under attack: the rivals go on razing whatever still stands,
    // and every swing would otherwise keep toasting "your village is under
    // attack!" long after the village stopped being anyone's — and the
    // bandits' next raid, which picks any standing player building, would
    // still sound the horn for it. The viewed seat's fall, for the same
    // reason as above: watching the Warlord's last stand in a replay, his
    // village stops being anyone's when his storehouse goes. Decided for
    // the whole frame before any event is read: the roster (applied above)
    // carries the death, and the elimination event says the same without
    // leaning on the roster having shipped alongside — so the strikes that
    // felled the storehouse, delivered ahead of the elimination they
    // caused, go quiet with the rest.
    const spectating =
      msg.outcome.state === MatchState.over ||
      playersMeta()[viewerId()]?.alive === false ||
      msg.events.some(
        e =>
          e.kind === GameEventKind.playerEliminated && e.player === viewerId(),
      );
    for (const event of msg.events) {
      if (
        event.kind === GameEventKind.raidIncoming &&
        event.player === viewerId() &&
        !spectating
      ) {
        // Non-positional on purpose: a warning must be heard wherever the
        // camera happens to be looking.
        play('raidHorn');
        pushToast(event.text);
      } else if (
        event.kind === GameEventKind.heraldIncoming &&
        event.player === viewerId() &&
        !spectating
      ) {
        // A rival lord announces the assault before it moves — the words
        // are composed here from the structured note, so the log stays
        // numbers and the screen owns the phrasing. The horn is the raid
        // horn on purpose: one sound means "look up, something is coming".
        play('raidHorn');
        // Through seatName, so two lords dealt the same playbook are told
        // apart here the way the cards tell them apart — and a seat with
        // no playbook (an AI's from a save older than the deal) is named
        // the way the cards name it, rather than "a rival lord".
        const name = seatName(event.attacker, playersMeta());
        const words =
          event.note === HeraldNote.retribution
            ? 'For the raid on our lands. We are coming!'
            : event.note === HeraldNote.finalAssault
              ? `${event.count ?? 'Many'} strong, and your walls will not hold!`
              : 'Our banners march on your gates!';
        // On the chat card rather than a notice's: a herald is someone
        // speaking to you, and the card that names its speaker is the one
        // the player already reads a rival's words on in multiplayer.
        pushChat(`Herald of ${name}`, words);
      } else if (
        event.kind === GameEventKind.playerEliminated &&
        event.player !== viewerId()
      ) {
        play('distantBell');
        pushToast('A rival banner has fallen!');
      } else if (
        event.kind === GameEventKind.damage &&
        event.player === viewerId()
      ) {
        // The solo worker delivers every seat's events; filter like raids.
        // Only struck *buildings* sound from here — this event exists for
        // player-owned damage alone (combat.ts filters at the source), so
        // it is an alarm bell, not the battle's soundtrack. Unit combat
        // sounds come from the animation layer, which sees every side.
        // A spectator hears neither: the bell is an alarm, and there is no
        // one left to answer it.
        if (spectating) continue;
        if (event.building) playAt('buildingHit', event.x, event.y);
        damageAlerts.report(event);
      } else if (
        event.kind === GameEventKind.objectiveComplete &&
        event.player === viewerId()
      ) {
        play('objectiveDone');
        const label = msg.mission
          ? MISSION_DEFS[msg.mission.id].objectives[event.index]?.label
          : undefined;
        pushToast(
          label ? `Objective complete: ${label}` : 'Objective complete',
        );
      } else if (
        event.kind === GameEventKind.monumentRising &&
        event.owner !== viewerId() &&
        !spectating
      ) {
        // The raid horn again: one sound means "look up, something is
        // coming", and this is the one thing coming that no wall stops.
        // That one is rising is the whole of the news: whose it is and
        // where it stands are what scouting is for, so the notice names
        // nobody and points nowhere.
        play('raidHorn');
        pushToast('A rival is raising a Monument!');
      } else if (event.kind === GameEventKind.gameOver) {
        // The monument that decided it, if one did, was shown above.
        play(event.winner === viewerId() ? 'victory' : 'defeat');
      }
    }
    // After the loop, not before it: strikes in the frame that ended the
    // match (or the seat) would otherwise reopen what was just dropped.
    if (spectating) damageAlerts.clear();
    // Keep the selected building's panel fresh (or clear it if destroyed).
    const sel = selectedBuilding();
    if (sel && msg.buildings) {
      const fresh = msg.buildings.find(b => b.id === sel.id);
      setSelectedBuilding(fresh ?? null);
    }

    // Grass and shore rocks make way for buildings (checked against the
    // mirror's pre-update state, so compare before applying).
    for (const d of msg.mapDeltas) {
      if (d.buildingAt >= 0) {
        grass.removeTile(d.idx);
        scatter.removeTile(d.idx);
      }
    }
    const wornTiles = msg.mapDeltas
      .filter(d => d.pathLevel !== 0)
      .map(d => d.idx);
    const paved = msg.mapDeltas.some(
      d => (d.pathLevel === 2) !== (mirror.map.pathLevel[d.idx] === 2),
    );
    const changes = mirror.apply(msg);
    // Trails thread between tiles, so which clumps they trample is only
    // knowable once the new path levels are in the mirror.
    if (wornTiles.length > 0) grass.clearUnderPaths(mirror.map, wornTiles);
    // The prints stamped on this grass belong to the same feet that just
    // wore it bare — the trail replaces them as the record. A rollback
    // correction ships the whole path grid with no deltas at all, so there
    // every print is re-tested rather than none.
    if (changes.refreshAll) footprints.resyncPaths();
    else if (wornTiles.length > 0) footprints.clearUnderPaths(wornTiles);
    if (paved || changes.refreshAll) roads.rebuild(mirror.map);
    for (const tile of changes.resourceCleared) scatter.removeTile(tile);
    if (changes.refreshAll) scatter.resyncAll(mirror.map);
    if (changes.refreshAll) terrain.repaintAll();
    else if (changes.repaintTiles.length > 0)
      terrain.repaintTiles(changes.repaintTiles);
    if (msg.buildings) {
      buildingSync.update(msg.buildings);
      roster = msg.buildings;
      feedWells();
      // A spectator has no huts to manage — the same rule the horn and the
      // damage haze go quiet under, and for the same reason: the seat's
      // quarries stop being anyone's problem when the seat falls.
      if (spectating) gatherAlerts.clear();
      else gatherAlerts.update(roster, viewerId());
    }
  }

  const unmountHud = mountHud(host, {
    selectArmy: () => controls.selectArmy(),
    deselect: () => controls.deselectAll(),
    pickUnit: (id, additive) => controls.pickUnit(id, additive),
    place: type => controls.setPlacement(type),
    armOrder: mode => controls.armOrder(mode),
    holdGround: () => void controls.holdGround(),
    stopUnits: () => void controls.stopUnits(),
    save: saveGame,
    saveReplay: async () => {
      // Empty means there is nothing to save: the server declines while
      // the room's outcome is undecided (another seat's game is not ours
      // to spoil); the solo worker answers at any point in the match.
      // The fog this match booted with — not the fog now: it belongs to
      // the world the recording starts from, which for a loaded save is
      // the moment that save was written.
      const data = await host.requestReplay(fogSeed);
      if (data === '') return null;
      // The store may suffix the name ("… (2)") when two saves land in the
      // same second; what it returns is what the file is actually called.
      return saveReplayFile(stampName(new Date()), data);
    },
    watchReplay: async () => {
      // The same recording "Save replay" would file, handed to the scratch
      // slot instead: watching the match back is not a reason to leave a
      // file on the player's shelf, and the one that is — the button right
      // beside it — is still there. Empty means the worker has no
      // recording to hand out at all (it is playing one back); the solo
      // match this button belongs to answers at any point.
      const data = await host.requestReplay(fogSeed);
      if (data === '') return false;
      await stageReplay(data);
      return true;
    },
    // Tile y is world z — the same straight mapping as the home focusOn.
    focus: (x, y) => renderer.rig.glideTo(x, y),
    // A seat's keep is where its storehouse stands, exactly as the match
    // opened on this client's own. A seat with nothing left standing
    // leaves the camera where it is — there is nowhere to go, and a
    // razed seat's fog is lifted anyway (see the loop's `fallen`).
    focusSeat: seat => {
      const keep =
        roster.find(
          b => b.type === BuildingTypeId.storehouse && b.owner === seat,
        ) ?? roster.find(b => b.owner === seat);
      if (keep) renderer.rig.glideTo(keep.x + keep.w / 2, keep.y + keep.h / 2);
    },
    // The minimap's world: live handles, assembled here because this is
    // where the mirror, the fog, the unit reader and the rig all meet.
    // The component polls them on its own clock — nothing here has to
    // know when (or whether) the chart is on screen.
    minimap: {
      map: mirror.map,
      fog,
      buildings: () => mirror.buildings.values(),
      units: () => init.reader.latest,
      season: () => seasons.chart,
      viewQuad: out => renderer.rig.viewQuad(out),
      jumpTo: (x, z) => renderer.rig.focusOn(x, z),
      glideTo: (x, z) => renderer.rig.glideTo(x, z),
      // Orders given on the chart, which are the map's own orders aimed
      // at a tile rather than down the camera.
      orderArmed: () => controls.orderArmed(),
      order: (x, z, secondary, px, py, queue) =>
        controls.orderAtMapPoint(x, z, secondary, px, py, queue),
    },
    // The dial: the sun follows the scene's year, so it agrees with the
    // snow; the lakes follow the sim's tick off the unit buffer, which is
    // fresh every publish where the roster frames are not.
    season: {
      yearAt: () => seasons.yearAt,
      valley: () => seasons.chart,
      simTick: () => init.reader.tick,
    },
  });
  teardown.push(unmountHud);

  // Hp bars sit parallel to the screen plane by copying the camera's
  // orientation — the live object, so a turn carries them round with it.
  sync.cameraQuaternion = renderer.rig.camera.quaternion;
  buildingSync.cameraQuaternion = renderer.rig.camera.quaternion;

  let fogLast = performance.now();
  // Reused every frame — viewBounds writes into it instead of allocating.
  const boundsScratch = {minX: 0, maxX: 0, minZ: 0, maxZ: 0};
  const frameScratch = {cx: 0, cz: 0, rx: 0, rz: 0, ext: 0};
  // Phones cap the loop at 30 fps: a 90 Hz panel otherwise renders the
  // whole valley 90 times a second, and the GPU is where the battery goes.
  // A skipped frame does nothing at all — every update below is time-based,
  // so play continues at full speed, drawn less often.
  const pacer = batteryFramePacer();
  const meter = new FrameMeter();
  // The loop renders through a context the teardown is about to drop, so it
  // has to be the first thing that stops — one more frame after dispose
  // would be drawing into nothing.
  let frame = 0;
  let running = true;
  teardown.push(() => {
    running = false;
    cancelAnimationFrame(frame);
  });
  function loop(): void {
    if (!running) return;
    const now = performance.now();
    // Every rAF callback is proof the page is visible — before the pacer,
    // so a skipped frame still counts. A long gap since the last one means
    // we were away and are back, and wakes the workers even when the
    // visibilitychange that should have said so was dropped.
    hidden.frame(now);
    // Asked before the pacer, so a frame the GPU is not ready for is not
    // also counted as one the cap has spent. See GameRenderer.gpuReady: the
    // loop must not run ahead of the GPU, or the pipeline fills with frames
    // that arrive on time and are already old.
    //
    // A camera under the player's hand raises the cap for as long as the
    // gesture lasts (see CameraRig.driving): a phone spares its battery by
    // drawing the valley half as often, which reads as the map lagging the
    // finger the moment the finger is what is moving it.
    if (!renderer.gpuReady() || !pacer.due(now, renderer.rig.driving(now))) {
      frame = requestAnimationFrame(loop);
      return;
    }
    // Fog first: the entity syncs below ask it what may be drawn, so it
    // has to reflect this frame's positions, not the last one's.
    // The map is drawn through the VIEWED seat — this client's own in a
    // match, and in a replay whichever seat the pointer or the seat chip
    // last turned to. Everything that hides things reads the seat off the
    // fog (the unit and building syncs, the footprints, the chart), so
    // this one write turns the whole view at once.
    //
    // Death lifts the fog: an eliminated seat is a spectator, and the
    // server has already stopped filtering what it sends us. The viewed
    // seat's death, since it is the view being drawn: watching the
    // Warlord's last stand in a replay, the valley opens when he falls.
    //
    // A decided match lifts it for everyone, on the same reasoning and
    // from the same server rule (server/src/sync.ts seesAll): nothing is
    // left to hide, and a seat beaten by a monument it never scouted is
    // owed a look at the thing that beat it.
    const fallen = playersMeta()[viewerId()]?.alive === false;
    const fogOn =
      fogEnabled() && !fallen && outcome().state !== MatchState.over;
    // The building pass is the exception that has to be told: it re-reads
    // its fog rule only when a roster lands, and the worker ships one only
    // when the roster CHANGES (simWorker's structural gate) — never at all
    // while playback is paused. Both of these change what the fog answers,
    // so both drive a pass:
    //
    //   the seat — the new seat's own storehouse would stay hidden,
    //   exactly as the rival's storehouse it was a moment ago;
    //   the lifting — F over a paused replay would light the ground and
    //   leave the rival's hut in it, which is not "reveal the valley".
    //
    // The unit and print passes run every frame and need no telling.
    const turned = fog.owner !== viewerId() || fog.enabled !== fogOn;
    fog.setOwner(viewerId());
    fog.setEnabled(fogOn);
    if (turned) buildingSync.update(roster);
    seasons.update(simTick(), speed(), performance.now() / 1000);
    buildingSync.cropFrame(seasons.chart.wheat, seasons.chart.shoots);
    fog.update(
      Math.min((now - fogLast) / 1000, 0.25),
      init.reader,
      roster,
      renderer.scene,
    );
    fogLast = now;
    // The camera moves before anything asks where it is looking. Picking,
    // culling, the stereo basis and every billboard read it below, and the
    // draw at the bottom is what the player actually sees — so they had all
    // better be the same camera.
    const dt = renderer.update();
    // A camera that moved slid the world under the cursor, so what is
    // hovered — and where an armed building would land — has changed even
    // though no pointer did. Without this the highlight and the ghost sit
    // where the camera used to be until the hand jogs the mouse.
    if (renderer.rig.consumeMoved()) controls.markHoverDirty();
    // Hover picking is deferred from pointermove (which can fire at
    // hundreds of Hz) to at most once per frame, here.
    controls.updateHoverIfDirty();
    // The view reaches the audio layer before the sync runs: the sync is
    // what files this frame's positional cues, and they pan and fade
    // against the frame they were heard in.
    const bounds = renderer.rig.viewBounds(3, boundsScratch);
    setAudioView(renderer.rig.viewFrame(3, frameScratch));
    setAudioPaused(speed() === 0);
    // Live, not snapshotted: which buildings can hide a man turns on the
    // fog, on a monument dropped for a rebuild, on a wreck still sinking,
    // and on how far a site has risen — none of which arrive with the
    // roster message. The flag is the DEV switch above and nothing else
    // ever clears it.
    if (xrayOutlines) sync.setOccluders(buildingSync.occluderBoxes());
    sync.update(
      now,
      controls.hoverUnit,
      controls.selected,
      speed() === 0,
      bounds,
    );
    // After the sync: it is what turned the augers this frame.
    iceHoles.update();
    buildingSync.highlight(
      controls.hoverBuilding,
      selectedBuilding()?.id ?? -1,
    );
    // While a new hut is being aimed, the ghost's own outline is the one
    // that answers the question — two squares over the same ground, in two
    // colors, would only be read as a conflict.
    selectedReach.update(placing() ? null : selectedBuilding(), mirror.map);
    // The muster flag rides the same gate: while a building is being aimed
    // the ghost owns the ground's attention.
    rallyFlag.update(placing() ? null : selectedBuilding());
    controls.prune();
    selectionFx.update(controls.selected, sync, now, myPlayerId());
    damageAlerts.update(now);
    water.update(now);
    mist.update(now);
    // Gone with the first flakes, back once the ground has let go.
    butterflies.update(
      now,
      Math.max(seasons.chart.snow, seasons.chart.falling),
    );
    // Trees the woodcutters are hitting. 0 while paused, like the
    // arrows: an axe frozen mid-swing leaves its tree frozen mid-shiver.
    scatter.update(speed() === 0 ? 0 : dt);
    // After sync.update: the stamps read the publish it just polled.
    footprints.update(now, speed() === 0);
    // Same view rect the unit sync culls against — sails and roof watches
    // off camera are not worth animating either.
    buildingSync.frame(speed() === 0 ? 0 : dt, bounds);
    // After both spawners — sync.update looses the field's arrows,
    // buildingSync.frame the towers' — so every flight loosed this frame
    // advances on this frame's clock. 0 while paused: arrows hang in the
    // air with the battle they belong to.
    arrows.update(speed() === 0 ? 0 : dt);
    // Everything above has had its say about this camera; draw it.
    // After the units are posed: a sled or a barrow is drawn from where
    // its man is, and bends him into the rope or over the handles.
    sleds.update(performance.now() / 1000, speed(), seasons.chart.snow);
    barrows.update(performance.now() / 1000, speed());
    renderer.render();
    const reading = meter.drawn(now);
    if (reading) setFrameReading(reading);
    // Last: the frame's queued cues become at most a couple dozen voices.
    audioFrame(now);
    frame = requestAnimationFrame(loop);
  }
  frame = requestAnimationFrame(loop);
  return screen;
}
