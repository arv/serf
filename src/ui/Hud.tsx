import {
  For,
  Show,
  createComputed,
  createEffect,
  createSignal,
  on,
  onCleanup,
  onMount,
  type JSX,
} from 'solid-js';
import {missionUrl} from '../app/gameConfig';
import {goto} from '../app/router';
import {latestSaveName} from '../app/saveStore';
import {play} from '../audio/audio';
import {hasKeyboard} from '../input/keyboard';
import {foreignChord, typingInto} from '../input/typing';
import {clearSeatStash} from '../net/lobbyClient';
import {MAX_CHAT_CHARS, sanitizeChatText} from '../protocol/chat.ts';
import * as NetState from '../protocol/netStateEnum.ts';
import type {Enum} from '../shared/enum.ts';
import type {AdminAction} from '../sim/commands';
import {TICKS_PER_SECOND} from '../sim/defs/balance';
import {BUILDING_DEFS, type BuildingTypeId} from '../sim/defs/buildings';
import * as BuildingType from '../sim/defs/buildingTypeIdEnum.ts';
import * as GoodId from '../sim/defs/goodIdEnum.ts';
import {goodEntries} from '../sim/defs/goods';
import type {TechId} from '../sim/defs/techs';
import type {UnitTypeId} from '../sim/defs/units';
import * as HaulPhase from '../sim/haulPhaseEnum.ts';
import * as MatchState from '../sim/matchStateEnum.ts';
import {AdminPanel} from './AdminPanel';
import {COMPACT, NARROW, ROOMY, SHORT, useMedia} from './breakpoints';
import {
  BUILD_GROUPS,
  buildKey,
  buildTab,
  buildUnlocked,
  tabForScroll,
} from './buildMenu';
import {
  EconomyPanel,
  LEDGER_ORDER,
  LEDGER_UNFOLD_MS,
  LedgerSheet,
} from './EconomyPanel';
import {fullscreen} from './fullscreen';
import * as HudPanel from './hudPanelEnum.ts';
import {
  LedgerIcon,
  EyeIcon,
  EyeOffIcon,
  FastIcon,
  FastestIcon,
  GoodIcon,
  LockIcon,
  PauseIcon,
  PlayIcon,
  BandIcon,
  MalletIcon,
  PopIcon,
  SpeakerIcon,
  SpeakerOffIcon,
  SwordsIcon,
} from './icons';
import {Minimap, type MinimapSource} from './Minimap';
import * as MinimapMode from './minimapModeEnum.ts';
import {MissionPanel, continueTarget} from './MissionPanel';
import {buildingName, goodName, seatName, techName} from './names';
import {SeasonDial, type SeasonSource} from './SeasonDial';
import {SelectionPanel} from './SelectionPanel';
import {Key} from './shortcut';
import {REPLAY_GEAR, SPEED_GEARS} from './speedControl';
import {
  cheatsAllowed,
  bandArm,
  buildAim,
  buildChord,
  debugJobs,
  debugOpen,
  fogEnabled,
  invariantViolations,
  minimapOpen,
  setMinimapOpen,
  chatOpen,
  setChatOpen,
  mission,
  muted,
  myPlayerId,
  netMode,
  dismissToast,
  netStatus,
  openPanel,
  outcome,
  outcomeReveal,
  placing,
  playersMeta,
  population,
  quitConfirm,
  replayMode,
  replayOver,
  selection,
  setBandArm,
  setFogEnabled,
  setOpenPanel,
  setQuitConfirm,
  setTechPanelOpen,
  setVolumePref,
  speed,
  stock,
  techPanelOpen,
  economyPanelOpen,
  setEconomyPanelOpen,
  toolWants,
  techs,
  toasts,
  toggleMuted,
  viewSeat,
  viewerId,
  volume,
  type OrderMode,
} from './store';
import {studyProgress01} from './techProgress.ts';
import {TechTreePanel} from './TechTreePanel';
import {
  BuildingTip,
  GoodTip,
  StudyTip,
  TextTip,
  TipWrap,
  TooltipLayer,
  tooltip,
} from './tooltip';
import {
  CHUNKY_BIG,
  CHUNKY_GOLD,
  CHUNKY_STONE,
  COMIC_LETTERING,
  WOOD_TOKENS,
  chunkyButton,
} from './woodStyle';

type GoodId = Enum<typeof GoodId>;
type HaulPhase = Enum<typeof HaulPhase>;

/** The debug jobs table's words for a haul's phase. */
const HAUL_PHASE_LABEL: Record<HaulPhase, string> = {
  [HaulPhase.open]: 'open',
  [HaulPhase.toPickup]: 'to pickup',
  [HaulPhase.toDropoff]: 'to dropoff',
};

/** The gears' faces. The numbers themselves come from speedControl, which
 * is what the keyboard steps through too — a second list here would be a
 * ladder the +/− keys could walk off the end of. */
const [PAUSED, NORMAL, FAST] = SPEED_GEARS;

/** What the keyboard offers, appended to every gear's tooltip where there
 * is a keyboard to offer it to. One pair walks the whole strip, the pause
 * at the bottom of it included, so every rung wears the same hint. */
const GEAR_KEYS = '(+ / −)';

const SPEEDS = [
  {
    value: PAUSED,
    icon: PauseIcon,
    label: 'Pause',
    hint: 'Orders you give still queue up.',
  },
  {
    value: NORMAL,
    icon: PlayIcon,
    label: 'Normal speed',
    hint: undefined as string | undefined,
  },
  {
    value: FAST,
    icon: FastIcon,
    label: 'Fast forward',
    hint: 'Runs the village at 3× speed.',
  },
];

/** Replays get one speed beyond the live game's fastest: nobody is issuing
 * orders, so there is no reaction time to protect. */
const REPLAY_SPEED = {
  value: REPLAY_GEAR,
  icon: FastestIcon,
  label: 'Full gallop',
  hint: 'Replay only. Runs the recording at 8× speed.',
};

/** A gear's tooltip body: what it does, then the keys that get to it. The
 * keys are dropped whole on a device with no keyboard, the way every other
 * hint in the HUD is — and 'Normal speed' has no prose at all, so the body
 * may be nothing but the keys. */
function gearBody(hint?: string): string | undefined {
  const parts = [hint, hasKeyboard() ? GEAR_KEYS : undefined].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : undefined;
}

/**
 * The goods the strip shows at all times: the ones a player glances at
 * every few seconds mid-decision. Everything else — the full nineteen,
 * arms and tools included — lives one tap away in the EconomyPanel. The
 * strip held all thirteen goods until the tools arrived; six more would
 * have wrapped it to two rows on every laptop (~74px a chip against
 * ~1174px of budget at 1440), and a strip that wraps pushes the whole
 * rail stack down the map.
 */
const HUD_GOODS: GoodId[] = [
  GoodId.wood,
  GoodId.stone,
  GoodId.food,
  GoodId.iron,
  GoodId.silver,
];
/**
 * The rest, in the order the strip takes them on as its row allows —
 * five goods is what a laptop can promise, and on a wide screen, or a
 * phone whose strip is the whole width of the glass, that left most of
 * the row as empty glass beside the chips. Arms first, because a
 * village arming for a fight counts spears; then wheat, the grain every
 * loaf and barrel starts from; gold; ale ahead of flour, since flour is
 * only ever on its way to becoming bread; water; the tools last, since
 * their wants already have a chip of their own in the centre rail.
 * Where each one *sits* is the ledger's order (LEDGER_ORDER), not this
 * one: a good joins its kin on the strip, not the end of the queue.
 */
const STRIP_EXTRAS: GoodId[] = [
  GoodId.spear,
  GoodId.sword,
  GoodId.bow,
  GoodId.wheat,
  GoodId.gold,
  GoodId.ale,
  GoodId.flour,
  GoodId.water,
  GoodId.axe,
  GoodId.pickaxe,
  GoodId.scythe,
  GoodId.hammer,
  GoodId.cauldron,
  GoodId.rod,
  GoodId.sled,
  GoodId.wheelbarrow,
];

// Every good once between the two lists, the way the ledger checks its
// columns: a good left off would never reach the strip however wide the
// screen, and one on both would be counted into a slot it never fills.
if (import.meta.env.DEV) {
  const listed = [...HUD_GOODS, ...STRIP_EXTRAS];
  if (
    listed.length !== LEDGER_ORDER.length ||
    !LEDGER_ORDER.every(g => listed.includes(g))
  )
    throw new Error('Hud: HUD_GOODS + STRIP_EXTRAS must list every good once');
}

/** Hover intent for the ledger, ms. Opening waits long enough that a
 * pointer crossing the strip on its way to the menu does not throw the
 * sheet open under it; closing waits long enough to forgive a pointer
 * that slips off an edge for a moment. */
const LEDGER_PEEK_OPEN_MS = 90;
const LEDGER_PEEK_CLOSE_MS = 220;
/** The longest press that still counts as a tap on the strip or the
 * ledger. Holding is how a touch asks a chip for its tooltip (tooltip.tsx
 * shows it at 260ms), and lifting from that must not also fold or unfold
 * the ledger. */
const LEDGER_TAP_MAX_MS = 250;

/** The wood-card's grain, URL-encoded for a data: URL. Fractal noise
 * stretched forty-fold along the board reads as long streaks of grain;
 * the matrix turns it into dark wood, see-through where the noise is low,
 * so the plank's own gradient shows between the streaks. */
const WOOD_GRAIN = encodeURIComponent(
  `<svg xmlns='http://www.w3.org/2000/svg' width='520' height='260'>` +
    `<filter id='g'>` +
    `<feTurbulence type='fractalNoise' baseFrequency='0.004 0.16' numOctaves='3' seed='7' stitchTiles='stitch'/>` +
    `<feColorMatrix values='0 0 0 0 0.42  0 0 0 0 0.2  0 0 0 0 0.1  2.6 0 0 0 -1.3'/>` +
    `</filter>` +
    `<rect width='100%' height='100%' filter='url(#g)' opacity='0.55'/>` +
    `</svg>`,
);

export function Hud(props: {
  onSpeed: (speed: number) => void;
  onPlace: (type: BuildingTypeId | null) => void;
  onArmOrder: (mode: OrderMode | null) => void;
  onHold: () => void;
  onStop: () => void;
  onHire: () => void;
  onCancelHire: (index: number) => void;
  onResearch: (tech: TechId) => void;
  onCancelResearch: (tech: TechId) => void;
  onTrain: (buildingId: number, unit: UnitTypeId) => void;
  onCancelTrain: (buildingId: number, index: number, unit: UnitTypeId) => void;
  onSave: () => void;
  onSaveReplay: () => void;
  /** Stage the match just finished and go watch it — the end card's own
   * button, which takes the page with it (see mount.tsx). */
  onWatchReplay: () => void;
  onAdmin: (action: AdminAction) => void;
  onFocus: (x: number, y: number) => void;
  onFocusSeat: (seat: number) => void;
  /** Say one line to every seat at the table (multiplayer only). */
  onChat: (text: string) => void;
  onSelectArmy: () => void;
  onDeselect: () => void;
  onPickUnit: (id: number, additive: boolean) => void;
  onSell: (buildingId: number) => void;
  onClearRally: (buildingId: number) => void;
  onRepair: (buildingId: number, repair: boolean) => void;
  onTogglePause: (buildingId: number, paused: boolean) => void;
  onSetRecipe: (buildingId: number, index: number) => void;
  onEnqueueForge: (buildingId: number, recipeIndex: number) => void;
  onCancelForge: (
    buildingId: number,
    index: number,
    recipeIndex: number,
  ) => void;
  minimap: MinimapSource;
  /** The season dial's live handles (see SeasonSource). */
  season: SeasonSource;
}) {
  // The sim rejects admin commands in a match (world.admin.enabled is
  // false), so every button here no-ops — except the fog toggle, which
  // never reaches the sim. Hide the panel rather than leave that one live.
  // Evaluated at mount, which is enough: runMatch sets netMode before it
  // mounts the HUD, so a networked match reads the gate closed however it
  // was entered.
  const adminMode =
    cheatsAllowed() && new URLSearchParams(location.search).has('admin');
  // Mid-match, the menu is the only place to ask. The browser will not take
  // the request from anywhere but a gesture, and this button is one.
  const fs = fullscreen();
  const [activeTab, setActiveTab] = createSignal(0);
  /**
   * The page actually on the glass, which is not the same question as which
   * tab is chosen and must not be answered with the same signal.
   *
   * activeTab is a decision — what the strip lights, where a chord lands,
   * where a reopened card stands — and showTab makes it the instant the
   * player clicks, because a tab that waits 300ms to light up reads as a
   * click that missed. This is a measurement, and it lags that decision by
   * exactly the length of the glide.
   *
   * The ribbon's `inert` hangs off this one. Off the decision it would
   * switch the page the player is still looking at off the moment they
   * asked for a different one: for the whole of a Village→Arms glide,
   * Village fills the frame with every button on it dead, and Arms takes
   * taps aimed at a page nobody can see yet. A tap landing in that window
   * is a tap on a building, from a player who has not noticed the ribbon
   * is still moving — the most ordinary thing in the world to do.
   */
  const [shownPage, setShownPage] = createSignal(0);
  /**
   * Small screen, either way up — the question every collapsible part
   * of the HUD actually wants answered. It used to be `(max-width:
   * 760px)`, which a phone held sideways fails: 844x390 is wide, and
   * that width bought it the desktop build card on a screen with a
   * third of the height to put one in.
   */
  const isCompact = useMedia(COMPACT);
  const isCoarse = useMedia('(pointer: coarse)');
  /**
   * A thumb is doing the pointing — either the device says so, or the
   * screen is small enough that one is doing it anyway. The question the
   * thumb rail and the placing bar both ask before they render: both exist
   * to give a finger what a mouse already has.
   */
  const hasThumb = (): boolean => isCoarse() || isCompact();
  /**
   * Upright and only upright — a phone narrow enough to stack, minus the
   * landscape phones that are also narrow (an iPhone SE sideways is 667x375
   * and inside NARROW). Almost nothing needs the distinction, because the
   * stylesheet gets it for free from cascade order: the SHORT block is
   * written after the NARROW one and simply overrides what it said. Markup
   * has no cascade, and the bottom row needs the answer in markup — stacked
   * it wants its controls at the end of the row, in a line it wants them at
   * the head. So it is spelled out here as the same two questions in the
   * same order, rather than as a third media query drawing the line again:
   * a `min-height: 521px` twin to SHORT leaves 520.5px in a gap where CSS
   * has stacked the row and this still says it hasn't.
   */
  const isNarrow = useMedia(NARROW);
  const isShort = useMedia(SHORT);
  const isUpright = (): boolean => isNarrow() && !isShort();
  // A mouse or trackpad — the thing that makes a drag draw a selection
  // band instead of panning the camera (controls.ts hands plain touch
  // drags to the rig). Not the same question as "is there a keyboard":
  // an iPad on a Folio, or any tablet with a Bluetooth keyboard, types
  // without ever gaining a pointer.
  const hasFinePointer = useMedia('(any-pointer: fine)');
  /**
   * The ledger. Where there is room the goods strip IS the ledger's
   * folded state: resting the pointer on it unfolds the full account in
   * place (a peek, gone when the pointer leaves), and its ledger chip
   * pins it open. A phone keeps the separate sheet — nothing hovers
   * there, and the sheet wants the whole screen anyway.
   */
  const docked = useMedia(ROOMY);
  const canHover = useMedia('(hover: hover) and (pointer: fine)');
  const [peeking, setPeeking] = createSignal(false);
  // Unpinned (the chip, or Esc) with the pointer still on it: the peek
  // stands down until the pointer leaves, or unpinning would do nothing.
  const [peekHushed, setPeekHushed] = createSignal(false);
  let peekTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(peekTimer));
  /** Where the pointer is headed while a hover-intent timer is pending
   * (null once it has fired). */
  let peekPending: boolean | null = null;
  const setPeek = (over: boolean): void => {
    clearTimeout(peekTimer);
    peekPending = over;
    peekTimer = setTimeout(
      () => {
        peekPending = null;
        setPeeking(over);
        if (!over) setPeekHushed(false);
      },
      over ? LEDGER_PEEK_OPEN_MS : LEDGER_PEEK_CLOSE_MS,
    );
  };
  /** Whether the pointer is on the strip, counting one that has only just
   * arrived: unpinning in the first moments after it did must hush the
   * peek too, or the pending timer reopens what was just closed. */
  const pointerOnStrip = (): boolean => peekPending ?? peeking();
  const peek = (e: PointerEvent, over: boolean): void => {
    if (e.pointerType === 'mouse') setPeek(over);
  };
  createEffect(
    on(
      economyPanelOpen,
      (open, was) => {
        if (was && !open && pointerOnStrip()) setPeekHushed(true);
      },
      {defer: true},
    ),
  );
  /** Whether the ledger stands open (the docked sheet unfolded). A peek
   * never opens over another panel: the tech tree and the ☰ menu drop
   * into the same space. */
  const ledgerOpen = (): boolean =>
    docked() &&
    (economyPanelOpen() ||
      (canHover() && peeking() && !peekHushed() && openPanel() === null));
  /**
   * A touch has no hover to peek with, so a tap on the strip opens the
   * ledger, and a tap on the strip or the unfolded sheet closes it. (The
   * handler sits on .hud-resources, which holds just those two.) Not
   * press-and-hold: holding a chip is already how a touch asks for its
   * tooltip, and the phone sheet scrolls, which a finger pinned to the
   * strip cannot do — so a long press is left to the tooltip. Where the
   * strip unfolds on hover, a mouse only pins from the ledger chip —
   * anywhere else it is hovering, and the strip has already unfolded
   * under it. Anywhere else a mouse click is a tap like any other.
   *
   * A tap closes whatever is showing, pinned or peeked — the ledger chip
   * included: toggling the pin instead would pin a sheet that only a
   * resting mouse had opened, on a touchscreen laptop, in answer to a tap
   * meant to close it. The pin is the hovering mouse's and the
   * keyboard's (a click with no press behind it), and only through the
   * chip.
   */
  let press = {pointer: '', at: 0};
  const pressStrip = (e: PointerEvent): void => {
    press = {pointer: e.pointerType, at: e.timeStamp};
  };
  const tapStrip = (e: MouseEvent): void => {
    const onChip = (e.target as Element).closest('.ledger') !== null;
    const keyboard = e.detail === 0;
    if (keyboard || (press.pointer === 'mouse' && docked() && canHover())) {
      if (onChip) setEconomyPanelOpen(!economyPanelOpen());
      return;
    }
    if (e.timeStamp - press.at > LEDGER_TAP_MAX_MS) return;
    if (docked() ? ledgerOpen() : economyPanelOpen()) {
      setEconomyPanelOpen(false);
      if (pointerOnStrip()) setPeekHushed(true);
    } else {
      setEconomyPanelOpen(true);
    }
  };
  let stripEl: HTMLDivElement | undefined;
  let resourcesEl: HTMLDivElement | undefined;
  /**
   * How many goods the strip shows: HUD_GOODS always — they wrap to a
   * second row sooner than go — and then as many of STRIP_EXTRAS as fit
   * in the rows the strip already takes. On a laptop that is the one row
   * beside the chrome; on a phone held upright, where the five goods
   * alone push population and the ledger onto a second row, it is that
   * second row filled out rather than left mostly glass. Never a row
   * more than the five need: a good is not worth a band of map.
   *
   * This keeps to "Standing still": every good's chip is cut to the same
   * three-digit slot, so the count depends on the window and the type,
   * not the stock — it changes when the player resizes, not when a barn
   * fills. (A count past 999 does outgrow its slot, and then a good
   * gives way rather than the strip wrapping.) Measured in the strip's own CSS pixels (the rects
   * divided by the HUD's zoom), which are what its padding, gaps and
   * margins are written in.
   */
  const [stripGoodCount, setStripGoodCount] = createSignal(HUD_GOODS.length);
  const stripGoods = (): GoodId[] => {
    const shown = new Set([
      ...HUD_GOODS,
      ...STRIP_EXTRAS.slice(0, stripGoodCount() - HUD_GOODS.length),
    ]);
    return LEDGER_ORDER.filter(g => shown.has(g));
  };
  const fitStrip = (): void => {
    if (!stripEl || !resourcesEl) return;
    // Where the browser cannot say, the row's own layout width against
    // its rect tells the same thing.
    const zoom =
      stripEl.currentCSSZoom ??
      (resourcesEl.getBoundingClientRect().width / resourcesEl.offsetWidth ||
        1);
    const width = (el: Element): number =>
      el.getBoundingClientRect().width / zoom;
    const px = (v: string): number => parseFloat(v) || 0;
    const style = getComputedStyle(stripEl);
    const gap = px(style.columnGap);
    const chips = [...stripEl.children];
    const goods = chips.filter(el => el.classList.contains('good'));
    if (goods.length === 0) return;
    // Every good's chip is the same slot, so one width stands for all of
    // them, shown or not.
    const good = goods.reduce((sum, el) => sum + width(el), 0) / goods.length;
    // Population and the ledger chip, rules and all: they follow the
    // goods on whatever row the goods leave them.
    const tail = chips
      .filter(el => !el.classList.contains('good'))
      .map(el => {
        const own = getComputedStyle(el);
        return width(el) + px(own.marginLeft) + px(own.marginRight);
      });
    // The row inside the panel's own frame, a pixel short so rounding
    // never tips the last chip over.
    const row =
      width(resourcesEl) -
      px(style.paddingLeft) -
      px(style.paddingRight) -
      px(style.borderLeftWidth) -
      px(style.borderRightWidth) -
      1;
    // flex-wrap's own line breaking, replayed: each chip goes on the row
    // it is on unless it would overhang it.
    const rows = (n: number): number => {
      let count = 1;
      let used = 0;
      for (const w of [...Array<number>(n).fill(good), ...tail]) {
        if (used > 0 && used + gap + w > row) {
          count++;
          used = w;
        } else {
          used += (used > 0 ? gap : 0) + w;
        }
      }
      return count;
    };
    const budget = rows(HUD_GOODS.length);
    const most = HUD_GOODS.length + STRIP_EXTRAS.length;
    let n = HUD_GOODS.length;
    while (n < most && rows(n + 1) <= budget) n++;
    setStripGoodCount(n);
  };
  onMount(() => {
    // The row's width, fitted at once. The strip's own size moves too —
    // the face arriving, a coarse pointer's padding, a count outgrowing
    // its slot — but fitStrip resizes the strip itself, and answering
    // that in the same callback is a notification at the same depth,
    // which the browser reports as a loop. So the strip's changes are
    // fitted a frame later instead.
    const row = new ResizeObserver(fitStrip);
    let frame = 0;
    const strip = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitStrip);
    });
    if (resourcesEl) row.observe(resourcesEl);
    if (stripEl) strip.observe(stripEl);
    onCleanup(() => {
      cancelAnimationFrame(frame);
      row.disconnect();
      strip.disconnect();
    });
  });
  /**
   * The ledger chip that has keyboard focus goes out of reach when the
   * fold turns — the unfolded strip is inert, the folded sheet hidden —
   * so focus crosses to its twin on the other side rather than falling
   * to the page. Read before the swap renders, moved once it has.
   */
  let stripChip: HTMLButtonElement | undefined;
  let sheetChip: HTMLButtonElement | undefined;
  createComputed(
    on(
      ledgerOpen,
      open => {
        const from = open ? stripChip : sheetChip;
        const to = open ? sheetChip : stripChip;
        if (from && document.activeElement === from)
          queueMicrotask(() => to?.focus());
      },
      {defer: true},
    ),
  );
  // Phones start with the build card folded to a pill; arming a placement
  // folds it again so the map is visible while you aim the ghost.
  const [buildOpen, setBuildOpen] = createSignal(false);
  const buildVisible = (): boolean => !isCompact() || buildOpen();
  const place = (type: BuildingTypeId | null): void => {
    props.onPlace(type);
    if (type !== null && isCompact()) setBuildOpen(false);
  };
  /**
   * Nobody else's clock: no server ticking this match, and no log playing
   * one back. Both are worlds this player doesn't own outright, and the
   * parts of the HUD that write to the world ask before they offer —
   * saving, loading, and hurrying time are all only a solo game's to do.
   */
  const isSolo = (): boolean => !netMode() && !replayMode();
  /**
   * Whether the speed cluster is holding exactly one control, and so can be
   * the same square as the ☰ beside it rather than a panel around a row.
   * isCompact() and isSolo() between them are the three <Show>s inside it:
   * a match puts the ping chip in the panel (and takes the speed control
   * out — you cannot hurry a match), a replay adds its own chip, fog eye
   * and divider, and away from COMPACT the one cycling button becomes a
   * button per speed.
   * Read here rather than asked of the DOM with :has, which drops the whole
   * rule on a browser that lacks it and costs more to recalculate on one
   * that doesn't. The markup knows; it can say so.
   */
  const speedIsSingle = (): boolean => isCompact() && isSolo();
  const menuOpen = (): boolean => openPanel() === HudPanel.menu;
  /** The newest saved game, as of the last time the menu was opened: what
   * the Load button reads to know whether there is anything to load, and
   * to name it. Read on open rather than once at mount, because saving
   * from this very menu makes a new file the newest one. Deliberately not
   * cleared while the next read is in flight — the button would flicker
   * disabled every time the menu came up — so this is the last answer,
   * not necessarily the current one. The click settles that itself. */
  const [lastSave, setLastSave] = createSignal<string | null>(null);
  const setMenuOpen = (open: boolean): void => {
    setOpenPanel(open ? HudPanel.menu : null);
    if (open) void latestSaveName().then(setLastSave);
  };
  /** Nothing in hand: what greys the rail's ✕ out, and what leaves M free
   *  to be the mute key rather than the move order. */
  const nothingSelected = (): boolean => selection().size === 0;
  /**
   * The thumb rail's Deselect ✕, which stands at whichever end of the rail
   * is the far one — the bottom of a tablet's column, the left of a phone's
   * row — so the buttons nearest the hand never move. Written once and
   * rendered from either end of the rail rather than placed once and moved
   * with CSS `order`: order moves the picture and leaves the markup where it
   * was, and a screen reader swiping this rail would have been offered the
   * ✕ last while looking at it first. It is a touch control by definition
   * (a keyboard has Esc, and the rail doesn't render this at all when there
   * is one), so the reading order is the only order it has.
   */
  const DeselectButton = (): JSX.Element => (
    <button
      classList={{reserved: nothingSelected()}}
      aria-hidden={nothingSelected()}
      tabindex={nothingSelected() ? -1 : undefined}
      {...tooltip(() => (
        <TextTip title="Deselect" body="Clears the selection." />
      ))}
      onClick={() => props.onDeselect()}
    >
      ✕
    </button>
  );
  /**
   * Build, the toggle — written once and rendered in two places, never
   * both at once: the pill at the foot of the HUD, and, where a sheet has
   * covered that spot, the button leading the strip at the sheet's own
   * foot, standing in the pill's very pixels. The whole point of that is
   * that the same tap opens and closes without the thumb moving, and two
   * buttons that have to be one button should be one button. Only the
   * class differs, because the stylesheet still has to tell a strip's
   * Build from the tabs beside it.
   *
   * Toggling rather than closing serves both: the strip's twin only ever
   * renders while the card is open, so `!buildOpen()` is false there —
   * and no pressed state on either, because the card standing open above
   * is the state.
   */
  const BuildToggle = (props: {class: string}): JSX.Element => (
    <button
      class={props.class + ' panel'}
      onClick={() => setBuildOpen(!buildOpen())}
    >
      <MalletIcon /> <Key label="Build" k="B" />
      {/* Hidden by the CSS everywhere the strip's twin can appear, so the
          two never come out different widths — and the placing bar is
          standing beside it there saying the same name in full. */}
      <Show when={placing() !== null}>
        <span class="cost">{buildingName(placing()!)}…</span>
      </Show>
    </button>
  );
  /**
   * The two controls that stand at the foot of the HUD — Build, and the
   * floating thumb rail — as one piece, because upright they share the last
   * line of the bottom row and a screen reader should meet them there. The
   * two calls in .hud-bottom render this at one end of the row or the other;
   * see the comment on the first of them.
   */
  const BottomControls = (): JSX.Element => (
    <>
      {/* Build is a toggle, and a toggle that moves is two buttons. It
          stands here whenever the open card leaves the spot free —
          upright the card is a line of the stack and the pill keeps its
          place under it, so this is the toggle and it never budges.
          Sideways the sheet covers this whole row, so the strip at the
          sheet's foot stands in for it instead, to the pixel (see
          BuildTabs). Off entirely on a desktop, where the card never
          folds and `buildVisible()` is always true. */}
      <Show when={!replayMode() && (!buildVisible() || isUpright())}>
        <BuildToggle class="hud-build-pill" />
      </Show>
      <Show when={hasThumb()}>
        <div class="hud-touch">
          {/* A phone's rail hangs from a margin — the right one upright,
              the bottom one sideways — so the far end is this one either
              way: the ✕ leads, the buttons that are always there keep
              the margin, and Muster stays nearest the thumb whether or
              not anything is selected. Only ever one of these two
              renders. */}
          <Show when={!hasKeyboard() && isCompact()}>
            <DeselectButton />
          </Show>
          {/* The minimap's door on small screens: the standing card
              below only renders where a corner can afford it, and a
              phone has no such corner either way up. The button wears a
              live thumbnail of the chart rather than an icon — standing
              awareness at no cost the button wasn't already paying: your
              white blob, rival colors, and the alarm pulse below when a
              warning knows a place. First in the rail — Muster and
              Deselect keep their spots nearest the thumb. */}
          <Show when={isCompact()}>
            <button
              class="map-thumb"
              aria-label="Map"
              classList={{
                active: minimapOpen(),
                alarm: toasts().some(t => t.focus !== undefined),
              }}
              {...tooltip(() => (
                <TextTip
                  title="Map"
                  body="Tap a spot to look there, or hold and drag to steer the camera."
                />
              ))}
              onClick={() => setMinimapOpen(!minimapOpen())}
            >
              <Minimap source={props.minimap} mode={MinimapMode.thumb} />
            </button>
          </Show>
          {/* The lasso is the only way to band-select without a pointer
              that drags one: bandArm() is what tells Controls to draw a
              band rather than let the camera have the drag, and this
              button is its only writer. So it retires for a mouse or
              trackpad — never for a keyboard, which types but cannot
              drag. */}
          <Show when={!hasFinePointer()}>
            <button
              classList={{active: bandArm()}}
              {...tooltip(() => (
                <TextTip
                  title="Band select"
                  body="Arm it, then drag a box over your people. The camera holds still."
                />
              ))}
              onClick={() => setBandArm(!bandArm())}
            >
              <BandIcon />
            </button>
          </Show>
          <button
            {...tooltip(() => (
              <TextTip
                title="Muster the army"
                body="Selects your soldiers in the field."
              />
            ))}
            onClick={() => props.onSelectArmy()}
          >
            <SwordsIcon />
          </button>
          {/* The tablet's column hangs from its bottom edge, so this is
              the far end here. See DeselectButton for why the ✕ is
              written at both ends of the rail rather than moved. */}
          <Show when={!hasKeyboard() && !isCompact()}>
            <DeselectButton />
          </Show>
        </div>
      </Show>
    </>
  );
  /**
   * The open ribbon, while it is open. BuildRibbon hands it over on mount
   * and takes it back on cleanup, because the card unmounts every time a
   * phone folds it and a stale node would be scrolled to no effect.
   */
  let ribbon: HTMLDivElement | undefined;
  /**
   * The tab a programmatic scroll is on its way to, or null when the
   * scroller is the player's.
   *
   * A smooth scroll from Village to Arms crosses Food, and every frame of
   * that crossing is a scroll event the handler below would otherwise read
   * as "the player is looking at Food" — so a click on the third tab lights
   * the second one for a sixth of a second on its way. Ignoring the
   * in-between readings is the whole job, and arriving is what normally
   * ends it: the reading that equals the target hands the scroller back.
   * The timer is for the arrival that never comes — a player grabbing the
   * ribbon mid-glide cancels the scroll — and releaseGuard is what it runs,
   * because letting go is only half of what that case needs.
   */
  let heading: number | null = null;
  let settling: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(settling));
  const reduceMotion = useMedia('(prefers-reduced-motion: reduce)');
  /** The tab the ribbon is actually parked on, or null while there is none. */
  const shownTab = (): number | null => {
    const el = ribbon;
    return el
      ? tabForScroll(el.scrollLeft, el.clientWidth, BUILD_GROUPS.length)
      : null;
  };
  /**
   * Let go of the guard — and reconcile the signal with where the ribbon
   * actually came to rest, which is the half that cannot be skipped.
   *
   * The guard exists to ignore readings that are not the target, and a
   * cancelled scroll never reaches the target: grab the ribbon while it is
   * gliding to Arms, drag back to Village, and every reading from that drag
   * — 1, then 0 — is one the guard throws away. Releasing it and no more
   * would leave `activeTab` on Arms with Village on the glass: the strip
   * lights the wrong tab, and the page the player is looking at is the one
   * `inert` has switched off. Scrolling is over by then, so no further
   * event would come along to put it right.
   */
  const releaseGuard = (): void => {
    heading = null;
    const i = shownTab();
    if (i !== null) setActiveTab(i);
  };
  /**
   * Show a tab, from the strip or from the keyboard — the signal for
   * everything that reads which tab is up, and the scroll for the ribbon
   * itself, which is the one place the answer is a position rather than a
   * number.
   *
   * Both, and in that order, because the ribbon is not always there to be
   * scrolled: a chord typed at a folded card names its tab before the card
   * exists, and the signal is what BuildRibbon reads to place itself when
   * it finally mounts.
   */
  const showTab = (i: number): void => {
    setActiveTab(i);
    const el = ribbon;
    if (!el) return;
    const left = i * el.clientWidth;
    // Already there — which is most clicks on the strip, because the tab
    // the player reaches for is usually the one already up. Nothing to
    // scroll, and so no scroll event coming: arming the guard below on a
    // scroll that will never happen would have it sit there ignoring the
    // player's own swipes until the timer let go of it.
    if (Math.abs(el.scrollLeft - left) < 1) {
      // Parked here and still gliding elsewhere is the one way that gets
      // interesting: click Arms, then change your mind and click Village
      // before the ribbon has left it. Returning here and no more would
      // leave the Arms glide running with nothing to stop it, and its
      // arrival would light Arms and show Arms — the tab clicked first,
      // not the one clicked last. Stopping it is scrolling to where it
      // already is, which is a snap point precisely because this branch
      // was taken, so nothing jumps.
      if (heading !== null) {
        heading = null;
        clearTimeout(settling);
        el.scrollTo({left, behavior: 'instant'});
      }
      return;
    }
    heading = i;
    clearTimeout(settling);
    settling = setTimeout(releaseGuard, 700);
    el.scrollTo({left, behavior: reduceMotion() ? 'instant' : 'smooth'});
  };
  /**
   * The ribbon — every tab's buildings at once, laid out as pages side by
   * side inside a horizontal scroller, so that a swipe changes tab.
   *
   * The snapping is CSS's and not a gesture handler's: `scroll-snap-type: x
   * mandatory` on the scroller and `scroll-snap-align: start` on each page
   * (the stylesheet below). That buys the whole of the feel for free — the
   * page follows the finger, a fling lands on one page rather than between
   * two (`scroll-snap-stop: always`, so a hard flick cannot skip Food), the
   * rubber-band at either end says there is no fourth tab, and a resize
   * re-snaps to the page that was showing instead of stranding the ribbon
   * mid-gap. A pointer handler doing the same by hand would have to
   * reimplement every one of those, and would still be wrong on a trackpad.
   *
   * So the scroll position is the truth and `activeTab` follows it: onScroll
   * reads which page is under the eye and tells the strip, live, so the
   * highlight crosses as the page does. Nothing drives the scroller from a
   * `createEffect` on the signal — that loop (scroll sets the signal, signal
   * scrolls) fights the finger mid-swipe. The two ways in are showTab, for
   * a click or a chord, and the player's own hand.
   *
   * Every tab is mounted, which the old one-tab-at-a-time ribbon was not,
   * so the two off-stage pages are `inert`: without it a screen reader
   * reads eighteen buildings for the six on screen, and Tab walks focus
   * onto a button two pages over — which the browser answers by scrolling
   * it into view, silently changing tab under a player who only wanted the
   * next button.
   */
  const BuildRibbon = (): JSX.Element => {
    let el!: HTMLDivElement;
    // The card mounts at scrollLeft 0, which is Village, and the tab that
    // was up when it folded — or the one a chord just named on its way to
    // opening it — is whatever activeTab says. No animation: this is where
    // the ribbon has always been standing, as far as the player knows.
    onMount(() => {
      ribbon = el;
      el.scrollLeft = activeTab() * el.clientWidth;
      // Stated rather than left to the scroll event that assignment
      // queues: until that event lands, shownPage would still be
      // answering for the ribbon before this one, and `inert` would have
      // the page on the glass switched off for a frame.
      setShownPage(activeTab());
    });
    // The guard goes with it. A phone folding the card mid-glide leaves a
    // target no scroller is heading for any more, and a timer that would
    // come due inside the next ribbon's life — one that mounts wherever
    // activeTab says and is owed no reconciling.
    onCleanup(() => {
      ribbon = undefined;
      heading = null;
      clearTimeout(settling);
    });
    return (
      <div
        class="hud-items"
        ref={el}
        onScroll={() => {
          const i = shownTab();
          if (i === null) return;
          // What is on the glass is never in doubt and never guarded: the
          // guard below is about which tab was *chosen*, and a page the
          // player can see is a page the player can press whoever chose
          // it and whatever the scroller is still doing.
          setShownPage(i);
          if (heading !== null) {
            if (i !== heading) return;
            heading = null;
            clearTimeout(settling);
          }
          setActiveTab(i);
        }}
      >
        <For each={BUILD_GROUPS}>
          {(group, i) => (
            <div class="build-page" inert={shownPage() !== i()}>
              <For each={group.types}>
                {type => (
                  <TipWrap tip={() => <BuildingTip type={type} />}>
                    <Show
                      when={unlocked(type)}
                      fallback={
                        <button disabled>
                          <LockIcon />{' '}
                          <Key label={buildingName(type)} k={buildKey(type)} />
                        </button>
                      }
                    >
                      <button
                        classList={{active: placing() === type}}
                        onClick={() => place(placing() === type ? null : type)}
                      >
                        <Key label={buildingName(type)} k={buildKey(type)} />
                        <span class="cost">
                          <For each={cost(type)}>
                            {([good, n]) => (
                              <span classList={{short: short(good, n)}}>
                                <GoodIcon good={good} size={11} />
                                {n}
                              </span>
                            )}
                          </For>
                        </span>
                      </button>
                    </Show>
                  </TipWrap>
                )}
              </For>
            </div>
          )}
        </For>
      </div>
    );
  };
  /**
   * The build card's tab strip — its head at a desk, and under COMPACT its
   * foot, where a thumb already is.
   *
   * Under SHORT it also leads with Build, in place of a ✕ closing the sheet
   * from the far end. SHORT is where the card becomes a sheet and covers
   * the whole bottom row, pill and all, so the button that folds it away
   * has to stand in the very place the pill that opened it stood — and then
   * the same tap twice opens and closes without the thumb moving. It is
   * full-bleed to the sheet's foot (the CSS) for exactly that reason: the
   * sheet's own padding is all the two positions would otherwise differ by,
   * and as it is they land within a pixel.
   * Upright there is no need. The card is a line of the stack rather than a
   * sheet over it, the pill is still standing underneath, and it is the
   * toggle itself.
   */
  const BuildTabs = (): JSX.Element => (
    <div class="hud-tabs">
      <Show when={isShort()}>
        <BuildToggle class="build-fold" />
      </Show>
      <For each={BUILD_GROUPS}>
        {(group, i) => (
          <button
            classList={{active: activeTab() === i()}}
            onClick={() => showTab(i())}
          >
            {group.label}
          </button>
        )}
      </For>
    </div>
  );
  const cost = (type: BuildingTypeId) => goodEntries(BUILDING_DEFS[type].cost);
  /**
   * A good this building's bill asks for that the stores cannot cover
   * today. Not a refusal — buildings go up on credit, and the cost written
   * under the button is what finishes the frame rather than what the castle
   * must hold to peg it out (see buildMenu.ts). What it buys the player is
   * the one thing the greyed-out button used to say honestly: this one will
   * stand and wait, and here is the good it will be waiting on.
   */
  const short = (good: GoodId, n: number): boolean => (stock()[good] ?? 0) < n;
  const unlocked = (type: BuildingTypeId): boolean =>
    buildUnlocked(type, techs().researched);

  // A building named from the keyboard has to bring its tab with it: the
  // chord can reach a mine while the Food tab is showing, and a placement
  // whose button is on a tab nobody is looking at is a ghost on the map
  // with nothing on the HUD claiming it. Clicking a button lands here too
  // and changes nothing — that tab was already the open one.
  //
  // The aim rather than the placement, because a chord that names a
  // building still locked behind research arms nothing at all, and that is
  // the case that needs the tab most: the answer to "why not" is the greyed
  // button with the lock on it. See buildAim in the store.
  createEffect(() => {
    const type = buildAim();
    if (!type) return;
    const i = buildTab(type);
    if (i >= 0) showTab(i);
  });
  // Phones fold the card down to a pill, and a chord typed at a folded card
  // would arm a building with nothing on screen to show for it.
  createEffect(() => {
    if (buildChord()) setBuildOpen(true);
  });
  /**
   * A menu, not a card: on a phone the open build card folds at the next
   * tap that lands anywhere else. Upright it stands in the stack with the
   * map open above it, and a player who taps a serf up there has moved on
   * — the menu they left open would otherwise sit under the selection
   * card's spot (the stylesheet hides that card while this one is open)
   * until they went back down to fold it by hand. Sideways the scrim
   * takes the tap first and folds the sheet itself; this then finds
   * nothing left to do.
   * The click, not the pointerdown: the map selects on pointerup, and
   * folding before then reshuffles the stack under a finger whose tap is
   * still being delivered — the selection card can grow into the very
   * pixels the finger is on and take the pointerup meant for the map.
   * By the click every other event of the tap has landed where it was
   * aimed. The pill is the one thing outside the card that is not "else":
   * it is the toggle, and it opens with this very click.
   */
  createEffect(() => {
    if (!isCompact() || !buildOpen()) return;
    const foldOnTapOutside = (e: MouseEvent): void => {
      if (!(e.target instanceof Element)) return;
      if (e.target.closest('.hud-build, .hud-build-pill')) return;
      setBuildOpen(false);
    };
    document.addEventListener('click', foldOnTapOutside);
    onCleanup(() => document.removeEventListener('click', foldOnTapOutside));
  });
  const soloMode = (): boolean => playersMeta().length <= 1;

  /**
   * Enter opens the chat line, the way it does in StarCraft and Warcraft:
   * no chord to learn, and the key a player reaches for to "say something"
   * anyway. Only in a networked match — solo has nobody to tell, and a
   * replay's seats are not at the table — and only when the key is not
   * already someone's: a field being typed into (typingInto), a button
   * or dialog holding focus (the quit card's autofocused Leave, where
   * Enter means leave), Alt+Enter (the fullscreen toggle), or a chord the
   * platform owns. The canvas never takes focus, so during play the
   * active element is the body itself — that, and only that, is the
   * state where Enter has nobody else to answer to. Once the line is
   * open the input has focus, so this sees Enter no more: the field
   * takes it as Send, Esc as Never mind (see the form below).
   */
  const onChatKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter' && e.code !== 'NumpadEnter') return;
    if (foreignChord(e) || e.ctrlKey || e.repeat || typingInto(e.target)) {
      return;
    }
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    if (!netMode() || replayMode() || chatOpen()) return;
    e.preventDefault();
    setChatOpen(true);
  };
  window.addEventListener('keydown', onChatKey);
  onCleanup(() => window.removeEventListener('keydown', onChatKey));
  /** Send what was typed, if anything was, and put the keyboard back. */
  const sendChat = (input: HTMLInputElement): void => {
    const text = sanitizeChatText(input.value);
    setChatOpen(false);
    if (text !== null) props.onChat(text);
  };
  /**
   * The seat chip's click: the next seat along, wrapping. Picking a seat's
   * people or buildings on the map is the ordinary way to turn the HUD
   * (Controls does it); the chip is for the seat whose people are nowhere
   * on screen, and for saying which seat it is at all. It lets the
   * selection go first: a card drawn for one seat over a strip counting
   * another's would be two ledgers open at once.
   *
   * And it takes the camera with it, because the fog turns too: the seat
   * whose people are nowhere on screen has, as a rule, never seen the
   * ground the camera is over, so staying put would answer the click with
   * an unbroken dark. Picking someone's man on the map is the case that
   * does NOT move — there the camera is already looking at what was
   * picked, and the point is to see that spot through his eyes.
   */
  const cycleSeat = (): void => {
    const seats = playersMeta().length;
    if (seats === 0) return;
    props.onDeselect();
    const next = (viewerId() + 1) % seats;
    viewSeat(next);
    props.onFocusSeat(next);
  };
  /** The chip's face. The recorded seat is "You" rather than "Player 1":
   * the recording is of your match, and a rival's name is what the other
   * seats have that this one does not need. */
  const seatLabel = (): string =>
    viewerId() === myPlayerId() ? 'You' : seatName(viewerId(), playersMeta());
  /** The speed strip: replays add one gear past the live game's fastest. */
  const speeds = (): typeof SPEEDS =>
    replayMode() ? [...SPEEDS, REPLAY_SPEED] : SPEEDS;
  /** This seat has fallen while the match plays on (multiplayer). */
  const eliminated = (): boolean =>
    outcome().state === MatchState.playing &&
    playersMeta()[myPlayerId()]?.alive === false;
  const [spectating, setSpectating] = createSignal(false);
  /** The outcome card was waved away to watch the world play on. */
  const [observing, setObserving] = createSignal(false);
  const won = (): boolean => {
    const o = outcome();
    return o.state === MatchState.over && o.winner === myPlayerId();
  };
  /**
   * The outcome card's one line. A monument is the only ending the card can
   * name: it is the only one the outcome records (MatchOutcome.monument),
   * and the one that most needs saying — it ends the match with the loser's
   * castle standing and nothing on their screen changed.
   */
  const outcomeLine = (): string => {
    const o = outcome();
    const monument = o.state === MatchState.over && o.monument !== undefined;
    if (!won()) {
      return monument && o.winner !== null
        ? `${seatName(o.winner, playersMeta())} finished a Monument. The valley is lost.`
        : 'The valley is lost.';
    }
    // A commission won on a monument says both: victorySystem lets the
    // monument decide it ahead of the checklist, whether or not the
    // commission asked for one.
    if (mission())
      return monument
        ? 'Your Monument stands. Word goes to the crown.'
        : 'Word goes to the crown.';
    if (monument) return 'Your Monument stands. The valley is yours.';
    return soloMode()
      ? 'The fields are yours to work.'
      : 'Every other seat is beaten.';
  };
  /** The commission a won campaign card offers to continue to, if any. */
  const nextMission = () => (won() ? continueTarget() : undefined);
  // The wood cards set their copy in Nunito, which only the start screen's
  // boards ask for, and index.html declares it font-display: block. A match
  // entered straight from a link would fetch it when its first card opens,
  // with the card's words invisible until it lands; ask for it up front.
  onMount(() => void document.fonts.load('800 16px Nunito'));
  /**
   * The one end-of-match card on screen. These states can genuinely overlap
   * — a tab that watched the storehouse fall and then slept past the room's
   * grace period is both 'over' and 'gone' — and each card is a full-screen
   * band, so without a strict order they stack into a double dialog. The
   * decided match outranks transport news: "Defeat" is the story, a swept
   * room is plumbing.
   */
  const endCard = ():
    | 'outcome'
    | 'gone'
    | 'eliminated'
    | 'replayOver'
    | undefined => {
    // A replay's outcome was decided when it was recorded; the only card
    // playback owes is the one that says the recording has run out.
    if (replayMode()) return replayOver() ? 'replayOver' : undefined;
    // Held back while the camera shows the monument that decided it.
    if (outcome().state === MatchState.over)
      return observing() || outcomeReveal() ? undefined : 'outcome';
    if (netMode() && netStatus()?.state === NetState.gone) return 'gone';
    if (eliminated() && !spectating()) return 'eliminated';
    return undefined;
  };
  // The menu now sits above the toasts (37 > 36), which sit above the end
  // cards (36 > 35) — so no number is left that keeps a decided match's
  // card over an open menu. Close the menu instead: the card takes the
  // screen, and the ☰ button under its scrim can't reopen it while the
  // card stands. The tech sheet is untouched — it still loses to the card
  // on z-index alone.
  createEffect(() => {
    if (endCard() !== undefined && menuOpen()) setMenuOpen(false);
  });
  /** What quitting walks away from — the one line the player should weigh
   * before answering, and it differs by mode: a solo world dies with the
   * tab, a room plays on, a recording loses nothing at all. */
  const quitStakes = (): string =>
    replayMode()
      ? 'The recording stays on the menu.'
      : netMode()
        ? 'The room plays on. Your seat is held.'
        : 'The village ends here. Anything unsaved is lost.';

  /** Heads and beds — on the strip, and on the ledger's first row when
   * the strip has unfolded into it. */
  const PopChip = () => (
    <span
      class="res pop has"
      classList={{full: population().pop >= population().cap}}
      {...tooltip(() => (
        <TextTip
          title="Population"
          body={
            population().pop >= population().cap
              ? 'Every bed taken. Workers and soldiers occupy beds too.'
              : `Serfs, workers and soldiers. The castle sleeps ${BUILDING_DEFS[BuildingType.storehouse].housing}, each house adds ${BUILDING_DEFS[BuildingType.house].housing}.`
          }
        />
      ))}
    >
      <span class="heads">
        <PopIcon /> <span class="num">{population().pop}</span>
      </span>
      /<span class="num">{population().cap}</span>
    </span>
  );
  /** The ledger chip: the rest of the goods live behind it. A button
   * styled as a chip, ruled off like population — it is not a good
   * either, it is where the other goods went. Where the strip unfolds
   * on hover this pins the ledger open (and unpins it); on a touch screen
   * it toggles the ledger like a tap anywhere else on the strip. Its
   * clicks are tapStrip's, which knows which of the two a click is. */
  const LedgerChip = (p: {ref: (el: HTMLButtonElement) => void}) => (
    <button
      ref={p.ref}
      class="res ledger has"
      classList={{active: economyPanelOpen()}}
      aria-pressed={economyPanelOpen()}
      {...tooltip(() => (
        <TextTip
          title="The Ledger"
          body={
            docked() && canHover()
              ? economyPanelOpen()
                ? 'Pinned open. Click to let it fold away.'
                : 'Every good the village owns, grouped by kind. Click to pin it open.'
              : 'Every good the village owns, grouped by kind. Tap the strip to open it, and again to close it.'
          }
        />
      ))}
    >
      <LedgerIcon />
    </button>
  );

  return (
    <>
      <style>{`
        /* ——— Modern glass HUD ———
           Glass panels rgba(14,16,15,0.72) + blur, hairline borders,
           one gold accent #e5c469 for active states. */
        #ui { font-family: 'Space Grotesk', system-ui, sans-serif; }

        /* ——— One size on every screen ———
           Every number below is a pixel chosen against a 1440x900 laptop,
           and on a 4K desktop that laptop fits into the glass two and a
           half times over — so the whole HUD is drawn at 2.4x there and
           takes the same share of the screen it always did. CSS zoom is
           a layout scale, so the cards really are bigger: text wraps where
           it wrapped, the sheets still scroll, clicks land where they
           look. index.html sets the number and carries the argument.

           Two things have to be handed back out of that multiplication.
           Viewport units resolve against the real window and are then
           scaled with everything else, so 70vw inside a 2.4x HUD covers
           168% of the screen; --screen-w/h are those units divided back
           down, and every rule below that means "a share of the screen"
           says it in those. Same for the system's own insets, which are
           real pixels of real hardware and must not grow. */
        #ui {
          zoom: var(--ui-scale);
          --screen-w: calc(100vw / var(--ui-scale));
          --screen-h: calc(100vh / var(--ui-scale));
          --safe-top: calc(var(--safe-top-raw) / var(--ui-scale));
          --safe-right: calc(var(--safe-right-raw) / var(--ui-scale));
          --safe-bottom: calc(var(--safe-bottom-raw) / var(--ui-scale));
          --safe-left: calc(var(--safe-left-raw) / var(--ui-scale));
        }
        /* The small viewport height, where the browser has it: on a phone,
           vh is the window with the browser's own bars pretended away, and
           a sheet sized by it hides its own footer under the address bar.
           @supports rather than the usual pair of declarations, because
           this is a custom property — its value is not parsed for units
           when it is declared, so an unknown one would not fall back to
           the line above; it would fail later, at every use site at once.
           One place to say all that now, rather than at each of them. */
        @supports (height: 1svh) {
          #ui { --screen-h: calc(100svh / var(--ui-scale)); }
        }

        /* ——— Standing still ———
           One rule decides this layout: the HUD may re-flow when the
           player acts on it, and never when the world merely ticks
           underneath. A stock rolling over from 9 to 10, a ping coming
           back 30ms slower, a worker finally reaching its post — none
           of those may move a control the player is already reaching
           for. Three habits carry the rule:
             · every live number sits in a slot cut for its widest
               value (.num), so the digits change inside a fixed box
             · everything that comes and goes mid-match lives in a rail
               — a top-anchored column growing down into empty sky —
               rather than inside a strip whose neighbours it would
               shove sideways
             · cards that hold controls are sized by their frame, not
               by their contents, and a control that doesn't apply
               right now keeps its space rather than closing the gap. */
        #ui {
          /* One build button's cell. The ribbon is a grid of these, so
             every tab draws the same card and every button holds its
             place whatever its label turns out to say. Wide enough for
             the worst button in the game — Weaponsmith at its full
             price wants 165px, and everything else is under 142. */
          --build-col: 172px;
          --build-row: 33px;
          /* The selection card's frame. Fixed, so a status line
             growing a word doesn't drag the Sell button sideways. */
          --sel-w: 430px;
          /* How far the HUD's two strips stand off the window's edges,
             before the system's own chrome is added to it. */
          --hud-margin: 12px;
          /* One square button, wherever a thumb is the pointer. The
             thumb rail is made of these; the Build pill stands beside
             the rail upright and has to be exactly as tall; and on a
             phone the speed button and the ☰ are the same square again
             in the opposite corner. One number rather than four
             literals, which drift the moment one of them is tuned. */
          --touch-btn: 52px;
        }
        /* A number that changes while you watch it: right-aligned in a
           slot wide enough for its largest value. The digits move, the
           box doesn't, and nothing downstream of it notices.

           A default, not a ruling — hence :where(), which takes the id's
           weight off. As #ui .num it outranked every class-only rule that
           tried to say otherwise, so the strip's left-aligned digits and
           the cap after "8/" sat right-aligned all the same, a lone digit
           standing as far from its own icon as from the next chip's. */
        :where(#ui) .num {
          display: inline-block;
          text-align: right;
          font-variant-numeric: tabular-nums;
        }

        /* ——— The three rails ———
           Everything transient — the research chip, connection
           trouble, the festival banner, toasts, the campaign
           checklist — hangs in one of three top-anchored columns
           instead of at some absolute top: of its own. Before this
           they all guessed at 56px and landed on each other: the
           festival banner under the debug table. In a rail they stack
           in flow order, an arrival pushes only what is below it, and
           the growth runs downward into the map — the one direction
           with nothing to disturb. */
        .hud-rail {
          position: absolute; top: 0;
          display: flex; flex-direction: column; gap: 6px;
          pointer-events: none;
        }
        .hud-rail > * { pointer-events: auto; }
        .hud-rail.left { left: 0; align-items: flex-start; }
        .hud-rail.center { left: 50%; transform: translateX(-50%); align-items: center; }
        /* Toasts share this rail, and they are the reason for the
           number: a notice must read over an end card's scrim. */
        .hud-rail.right { right: 0; align-items: flex-end; z-index: 36; }
        #ui .panel {
          background: rgba(14, 16, 15, 0.72);
          -webkit-backdrop-filter: blur(14px);
          backdrop-filter: blur(14px);
          border: 1px solid rgba(255, 255, 255, 0.09);
          border-radius: 14px;
          box-shadow: 0 4px 24px rgba(0, 0, 0, 0.35);
          color: #eceade;
          font-size: 13px;
        }
        #ui button {
          font-family: inherit;
          font-size: 13px;
          font-weight: 500;
          color: #eceade;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px;
          padding: 7px 12px;
          cursor: pointer;
          transition: background 0.15s, border-color 0.15s, color 0.15s;
        }
        #ui button:hover:not(:disabled) {
          background: rgba(229, 196, 105, 0.14);
          border-color: rgba(229, 196, 105, 0.45);
        }
        #ui button:disabled {
          cursor: default;
          color: #6d6f68;
          background: rgba(255, 255, 255, 0.025);
          border-style: dashed;
          border-color: rgba(255, 255, 255, 0.12);
        }
        /* Selected must beat hovered. The hover rule above outranks a
           bare .active (its :not() counts toward specificity), which
           left a clicked button showing plain hover styling — invisible
           right when the player clicks. The twin selector restates the
           choice with :hover attached, which is strictly more specific
           than the hover rule itself, so it wins wherever either sits
           in the sheet. The solid border keeps "chosen" readable next
           to "merely under the cursor". */
        #ui button.active,
        #ui button.active:hover:not(:disabled) {
          background: rgba(229, 196, 105, 0.3);
          border-color: #e5c469;
        }
        #ui button:focus-visible { outline: 2px solid #e5c469; outline-offset: 2px; }
        /* The shortcut letter, bolded in place inside its own label (see
           shortcut.tsx). Same gold as every other "this is live" accent. */
        #ui .kbd { font-weight: 700; color: #e5c469; }
        /* A locked button is not a shortcut worth teaching right now, so
           the letter goes grey with the rest of the label — gold on a
           dashed disabled button reads as "press me". */
        #ui button:disabled .kbd { color: inherit; }
        #ui .cost {
          margin-left: 6px; white-space: nowrap;
          font-size: 11.5px; color: #b6b3a6;
          font-variant-numeric: tabular-nums;
        }
        #ui .cost svg { margin-left: 4px; vertical-align: -1px; }
        /* A good the stores are short of. Amber rather than the tooltip's
           red: nothing is refused here — the site takes the order and
           stands waiting for that load — so the chip means "later", not
           "no". Red is kept for the costs that really are paid at the
           counter (training, research), which is the whole distinction the
           colour is carrying. */
        #ui .cost .short { color: #d98a6a; }

        /* ——— Layer order ———
           #ui is position:fixed, so everything below shares one stacking
           context and anything that overlaps needs a number here rather
           than a lucky spot in the DOM.
             (auto) the HUD proper: top strips, build card, selection card
             11     floating touch actions, over the map
             19/20  the tech sheet's scrim and the sheet itself — modal
             30     notices that outrank an open sheet: net trouble
             35     end-of-match cards, which outrank everything but the
                    layer that must land on them: toasts
             36     the right rail — toasts live in it, and "Replay saved"
                    answers a button on an end card, so it has to read
                    over the card's scrim
             37     the ☰ menu — it drops into the same corner the right
                    rail fills, and a notice sliding in over the buttons
                    the player is aiming at would also steal their clicks.
                    Numerically this puts the menu over the end cards too,
                    which the cards must not allow; an effect below closes
                    the menu the moment a card comes up, so the two never
                    actually stack.
           Two things are off this scale entirely, both in the browser's
           top layer and so over every number above: the quit question,
           a modal <dialog> lifted by showModal(), and the tooltips,
           lifted by the popover attribute (see tooltip.tsx). A tip has
           to read over anything it is asked about, and the top layer is
           that promise kept without a number to maintain. */

        /* ——— The top region ———
           A grid, so nothing up here has to guess at anyone else's
           size. Row one is the goods strip beside the chrome; row two
           is the rest of the screen, which the rails hang from. Every
           number this used to need is now a consequence of the layout:
           the strip no longer reserves 240px for a cluster whose real
           width is 179, and the rails no longer start at a hardcoded
           56px that a strip wrapping to two rows would have run
           straight through.
           The system's own chrome is not a phone question either: an
           iPad in landscape has a home indicator too, and env() is
           simply 0 on the machines that have none. So the insets are
           part of the base frame rather than something a breakpoint
           remembers to add — the version that gated them on width put
           the goods strip under the notch of every phone held
           sideways. */
        .hud-top {
          position: absolute;
          top: calc(var(--hud-margin) + var(--safe-top));
          right: calc(var(--hud-margin) + var(--safe-right));
          bottom: calc(var(--hud-margin) + var(--safe-bottom));
          left: calc(var(--hud-margin) + var(--safe-left));
          display: grid;
          grid-template-columns: minmax(0, 1fr) auto;
          grid-template-rows: auto minmax(0, 1fr);
          column-gap: 12px; row-gap: 8px;
          pointer-events: none;
        }
        .hud-rails { grid-column: 1 / -1; grid-row: 2; position: relative; }

        .hud-resources {
          grid-column: 1; grid-row: 1;
          display: flex; justify-content: center; min-width: 0;
          position: relative; /* the ledger sheet stands over the strip */
        }
        /* ——— The strip unfolding into the ledger ———
           The sheet (EconomyPanel's LedgerSheet) stands over the strip
           and grows out of its rectangle. The strip stays underneath,
           still sizing this row, but gives up its panel the moment the
           sheet appears — the sheet starts as exactly that rectangle in
           exactly that dress, so the swap is invisible — and its chips
           fade out over the sheet as the ledger slides in beneath them.
           Folding back, the chips return as the box closes on them and
           the panel comes back once the sheet has gone. The strip is on
           top throughout — until the fold is over, and only then back
           down under the phone scrims where it normally sits — so it is
           made untouchable while unfolded: the pointer belongs to the
           sheet under it. */
        #ui .hud-resources > .strip {
          position: relative; z-index: 0;
          transition:
            z-index 0s ${LEDGER_UNFOLD_MS}ms,
            background-color 0s ${LEDGER_UNFOLD_MS}ms,
            border-color 0s ${LEDGER_UNFOLD_MS}ms,
            box-shadow 0s ${LEDGER_UNFOLD_MS}ms,
            backdrop-filter 0s ${LEDGER_UNFOLD_MS}ms,
            -webkit-backdrop-filter 0s ${LEDGER_UNFOLD_MS}ms;
        }
        #ui .hud-resources > .strip.unfolded {
          z-index: 21; pointer-events: none;
          background-color: transparent; border-color: transparent;
          box-shadow: none;
          backdrop-filter: none; -webkit-backdrop-filter: none;
          transition: none;
        }
        #ui .hud-resources > .strip > * {
          transition:
            opacity 120ms linear 60ms,
            background 0.15s, color 0.15s;
        }
        #ui .hud-resources > .strip.unfolded > * {
          opacity: 0;
          transition: opacity 80ms linear, background 0.15s, color 0.15s;
        }
        /* One override for the strip and everything in it, so no later,
           more specific rule can slip a transition past it. */
        @media (prefers-reduced-motion: reduce) {
          #ui .hud-resources > .strip,
          #ui .hud-resources > .strip * { transition: none !important; }
        }
        .hud-resources > .strip {
          pointer-events: auto; max-width: 100%;
          display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 2px;
          padding: 5px 8px; border-radius: 12px;
        }
        .hud-resources span.res {
          /* The gap and the count's slot, named because population
             builds its own slot out of both (see .heads). */
          --res-gap: 3px; --res-slot: 3ch;
          display: inline-flex; align-items: center; gap: var(--res-gap);
          padding: 3px 9px; border-radius: 8px;
          font-size: 13.5px; font-weight: 500; color: #e9e6dd;
          opacity: 0.35;
        }
        /* Three digits' worth of slot per good. This strip sits dead
           centre and every count in it changes on its own, so without
           a fixed slot one barn filling past 99 walks every chip
           sideways — the most-watched row on screen, twitching at
           whatever rate the village happens to produce. (Five goods
           at the least, and more where the row has room — see
           fitStrip — then population and the ledger; the rest of the
           goods live in the EconomyPanel.) The same slot is what lets
           fitStrip count chips once per resize rather than per tick,
           and why wrapping settles: the break lands in the same place
           every time, because the widths never move.

           The digits sit at the left of that slot, against their icon:
           right-aligned, a lone 0 stood two blank characters away from
           the good it belonged to, which read as a gap between chips
           rather than as one chip. Growing rightward into the slot's
           own slack moves nothing downstream — the box is what holds
           the strip still, not which end the digits start from. */
        .hud-resources span.res .num { min-width: var(--res-slot); text-align: left; }
        .hud-resources span.res:hover { background: rgba(255, 255, 255, 0.06); }
        .hud-resources span.res.has { opacity: 1; }
        /* Heads and beds. Ruled off from the goods because it is not one —
           it is the ceiling everything else is spent under. */
        .hud-resources span.res.pop {
          margin-left: 6px; padding-left: 13px;
          border-left: 1px solid rgba(255, 255, 255, 0.14);
          color: #c8c4b5;
        }
        /* "8/10". The cap takes a goods slot, digits at its left, so the
           slash ends where the cap begins. The head count can't do the
           same — growing a digit, it would shove the slash — so its slot
           opens before its icon instead: the icon and the count are
           packed to the right of a box sized for icon, gap and a full
           slot. The count still grows leftward into slack, and the icon
           rides along against it rather than standing two blanks off, as
           it did when the slack sat between them. 14px is PopIcon's. */
        .hud-resources span.res.pop .heads {
          display: inline-flex; align-items: center; justify-content: flex-end;
          gap: var(--res-gap);
          min-width: calc(14px + var(--res-gap) + var(--res-slot));
        }
        .hud-resources span.res.pop .heads .num { min-width: 0; }
        .hud-resources span.res.pop.full { color: #e5c469; }
        /* The ledger chip is a real button wearing the chip's clothes:
           #ui button's own box is reset so it sits flush in the row. */
        #ui .hud-resources button.res.ledger {
          min-height: 0; margin-left: 6px; padding: 3px 9px 3px 13px;
          border: 0; border-radius: 8px;
          border-left: 1px solid rgba(255, 255, 255, 0.14);
          background: none; color: #c8c4b5;
        }
        #ui .hud-resources button.res.ledger:hover,
        #ui .hud-resources button.res.ledger.active {
          background: rgba(255, 255, 255, 0.08); color: #e9e6dd;
        }
        /* Research lives in the centre rail, not in the goods strip.
           It comes and goes with a click on the abbey, and inside the
           strip its arrival shunted every good sideways by half a chip
           — a strip that rearranges itself the moment you start a
           study is a strip you cannot read at a glance. */
        .research-chip {
          position: relative; overflow: hidden;
          padding: 3px 11px !important;
          font-size: 12px; border-radius: 8px !important;
        }
        .research-chip .fill {
          position: absolute; inset: 0 auto 0 0;
          background: rgba(229, 196, 105, 0.28);
          transition: width 0.4s;
        }
        .research-chip .label { position: relative; }
        #ui button.hud-toolwants {
          min-height: 0; padding: 3px 11px; font-size: 12px;
          border-radius: 8px; color: #e5c469;
          display: inline-flex; align-items: center; gap: 7px;
        }
        .hud-toolwants .tw { display: inline-flex; align-items: center; gap: 3px; }
        /* Left in its slot for the strip's reason: against its icon. */
        .hud-toolwants .tw .num { min-width: 2ch; text-align: left; }

        .hud-nettrouble {
          padding: 8px 18px;
          color: #e8b7a0;
          z-index: 30;
        }
        #ui .net-chip {
          font-size: 12px;
          color: #9fae9a;
          padding: 0 8px;
          align-self: center;
        }
        /* Four digits of round-trip, right-aligned. It updates every
           ping, and it used to sit left of the ☰ inside one right-hand
           cluster: a lucky 9ms reply moved the menu button a whole
           character to the right, under a cursor already travelling
           to it. */
        #ui .net-chip .num { min-width: 4ch; }

        /* ——— Top-right chrome ———
           Two boxes, not one. The ☰ is the fixed point: last in a
           right-anchored row, so nothing that appears to its left can
           push it. The speed cluster's right edge is pinned the same
           way, with the buttons at that end and the informational
           chips — ping, Replay, the fog eye — filling in leftward.
           Every control keeps its pixel; only the labels drift, and
           they drift into empty sky. */
        .hud-chrome {
          grid-column: 2; grid-row: 1;
          display: flex; align-items: flex-start; gap: 8px;
          pointer-events: none;
        }
        .hud-chrome > * { pointer-events: auto; }
        #ui .hud-menu-btn {
          width: 38px; height: 38px; padding: 0;
          display: grid; place-items: center;
          border-radius: 12px;
        }
        .hud-speed {
          display: flex; align-items: center; gap: 4px;
          padding: 5px 6px; border-radius: 12px;
        }
        #ui .hud-speed button {
          background: transparent; border: none; border-radius: 8px;
          color: #cfccc2; font-size: 12px; padding: 5px 11px;
        }
        #ui .hud-speed button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.08); color: #f0ede4; border: none; }
        #ui .hud-speed button.icon { width: 30px; height: 26px; padding: 0; display: grid; place-items: center; }
        #ui .hud-speed button.active { background: #e5c469; color: #0e100f; border: none; }
        #ui .hud-speed .div { width: 1px; height: 16px; margin: 0 2px; background: rgba(255, 255, 255, 0.12); }
        /* The replay's seat chip: a name, weighted like a heading so it
           reads as "who" rather than as one more gear. It sits among the
           informational chips at the cluster's left, so a longer name
           grows into open sky and moves no button. */
        #ui .hud-speed button.seat-chip { font-weight: 600; }

        /* Hung from the top of the rail region rather than a measured
           52px below the top of the screen: the chrome it drops out of
           is the row above, so the grid has already worked out where
           that is — on a phone, where the chrome sits under a strip
           that may have wrapped, as much as on a desktop. */
        .hud-menu {
          position: absolute; top: 0; right: 0; width: 200px;
          display: flex; flex-direction: column; gap: 6px;
          padding: 10px 12px; pointer-events: auto;
          z-index: 37;
        }
        .hud-menu .menu-head {
          display: flex; justify-content: space-between; align-items: center;
          margin-bottom: 2px; font-weight: 600; color: #f0ede4;
        }
        .hud-menu .menu-close { min-width: 0; padding: 2px 8px; }
        .hud-menu .menu-sound { display: flex; align-items: center; gap: 8px; }
        #ui .menu-sound .menu-mute {
          min-width: 0; padding: 4px 8px; line-height: 0;
          display: flex; align-items: center; justify-content: center;
        }
        .menu-sound input[type='range'] { flex: 1; min-width: 0; accent-color: #e5c469; }
        .menu-sound input[type='range']:disabled { opacity: 0.4; }

        .hud-bottom {
          position: absolute;
          left: calc(var(--hud-margin) + var(--safe-left));
          right: calc(var(--hud-margin) + var(--safe-right));
          bottom: calc(var(--hud-margin) + var(--safe-bottom));
          display: flex; align-items: flex-end; gap: 10px; pointer-events: none;
        }
        .hud-build {
          pointer-events: auto; flex: 0 1 auto; min-width: 0;
          display: flex; flex-direction: column; gap: 8px; padding: 10px;
        }
        /* A half-typed chord is a mode, and a mode has to be visible or the
           next keystroke goes somewhere the player didn't mean it to. The
           whole card lights rather than a word inside it: the letter being
           waited for could be any of the fifteen buttons below. */
        .hud-build.chording { border-color: #e5c469; }
        .build-head {
          display: flex; align-items: baseline; gap: 8px;
          font-size: 12px; font-weight: 600; letter-spacing: 0.04em;
          color: #cfccc2;
        }
        .build-head .chord-hint { font-size: 11.5px; font-weight: 400; color: #8f8c83; }
        .hud-build.chording .build-head .chord-hint { color: #e5c469; }
        .hud-tabs {
          display: flex; gap: 2px; padding: 3px; align-self: flex-start;
          background: rgba(0, 0, 0, 0.35); border-radius: 9px;
        }
        /* :not(.build-fold) — every button in the strip is a tab
           except the one that isn't. Build wears .panel, and a bare
           tag selector here outranks that class, so without this the
           panel was quietly doing nothing: transparent, borderless,
           7px-cornered — a tab in all but name. */
        #ui .hud-tabs button:not(.build-fold) {
          padding: 4px 14px; font-size: 12px; font-weight: 600; letter-spacing: 0.04em;
          color: #a3a099; background: transparent; border: none; border-radius: 7px;
        }
        #ui .hud-tabs button:not(.build-fold):hover:not(.active) { color: #f0ede4; background: transparent; border: none; }
        #ui .hud-tabs button.active { background: #e5c469; color: #0e100f; }
        /* The frame the tabs live in, and a scroller across them: every
           tab is a page one frame wide, the pages stand in a row, and
           the row snaps. That is the whole of swipe-to-change-tab (see
           BuildRibbon) — the finger drags the row, the snap decides
           which page it lands on, and the strip above only reports what
           the scroller already did.
           One size for all three tabs, which the card has always needed
           for its own reason: shrink-to-fit made it a different width
           per tab — a six-building tab 613px, a two-building one 295px
           — so picking a tab jumped the card's whole right edge by
           three hundred pixels and every button under the cursor with
           it. A row of equal pages is that guarantee made structural
           rather than restated per tab. */
        .hud-items {
          display: flex;
          width: calc(3 * var(--build-col) + 12px);
          max-width: 100%;
          /* A floor, not a flat height. The frame still has to be the
             same frame on every tab, and it is: the pages stand in a
             row and stretch to the tallest of them, so the card is
             Arms' height whichever tab is up, and Village carries the
             empty cells — the same price SHORT already pays for the
             same guarantee, and for the same reason.
             Two flat rows could not hold Arms. Seven buildings over
             three columns is three rows, so that tab overflowed on
             every desktop, and the scrollbar that answered for the
             missing row was a classic one on the machines that have
             them: it took its 15px out of the page, which cost the
             third column, which made a fourth row, which kept the
             scrollbar. A frame that grows by a row instead has nothing
             to scroll and nothing to scroll with — and it grows again
             on its own when a squeezed card drops to two columns, or
             when a tab gains a building. */
          min-height: calc(2 * var(--build-row) + 6px);
          overflow-x: auto;
          overflow-y: hidden;
          /* mandatory, not proximity: there is no resting place between
             two tabs, so a swipe that stops short has to finish. It is
             also what re-seats the showing page when the frame is
             resized — a rotation, a selection card opening beside the
             ribbon — instead of leaving it stranded across a seam.
             scroll-snap-stop keeps a hard flick from skipping Food:
             one swipe is one tab, always. */
          scroll-snap-type: x mandatory;
          /* The ribbon is the end of the line for a horizontal swipe.
             Without this, a flick past Arms walks the browser's own
             back gesture and the player leaves the match. */
          overscroll-behavior-x: contain;
          /* The tab strip is the position indicator; a scrollbar under
             the buildings would be a second one, and on a desktop it
             would eat a row of the frame to say what three highlighted
             words already say. */
          scrollbar-width: none;
        }
        .hud-items::-webkit-scrollbar { display: none; }
        /* One tab's worth of buildings: exactly the frame's width, so
           that page N sits at scrollLeft N × width and tabForScroll can
           do the division (see buildMenu.ts). No gap between pages for
           the same reason — a gutter would put the arithmetic out by
           one gutter per tab, and there is nothing to see in it anyway.
           The grid inside is the old ribbon unchanged: auto-fill rather
           than a flat three, so a cell is never allowed below
           --build-col and a squeezed card — a narrow desktop with a
           selection card beside it, a landscape phone — drops to two
           columns and then one instead of slicing "Weaponsmith ⛏10 🪨6"
           off mid-price. */
        .build-page {
          flex: 0 0 100%; min-width: 0; min-height: 0;
          scroll-snap-align: start; scroll-snap-stop: always;
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(var(--build-col), 1fr));
          grid-auto-rows: var(--build-row);
          gap: 6px;
          align-content: start;
          overflow-y: auto;
        }
        /* The tooltip wrapper is what the grid actually places; the
           button has to fill it to keep the cell's edges. */
        .build-page > .tipwrap { display: block; min-width: 0; }
        #ui .hud-items button {
          width: 100%; height: 100%; min-height: 0;
          display: flex; align-items: center; justify-content: flex-start;
          padding: 0 10px; overflow: hidden;
        }
        #ui .hud-items button .cost { margin-left: auto; padding-left: 6px; }

        .hud-selection {
          pointer-events: auto; flex: 0 0 auto; min-width: 0; margin-left: auto;
          width: var(--sel-w); padding: 12px 14px;
        }

        /* ——— The minimap card (desktop and tablet only) ———
           Last in the bottom row, so the corner is its fixed home: the
           selection card comes and goes to its left and the chart never
           moves for it. Its own auto margin pins it right when nothing
           is selected; with the selection card standing, that card's
           auto margin is already pushing, so this one stands down — two
           auto margins would split the free space and float the
           selection card into the middle of the screen. */
        .hud-minimap { pointer-events: auto; flex: 0 0 auto; margin-left: auto; padding: 8px; }
        .hud-selection + .hud-minimap { margin-left: 0; }
        .hud-minimap .minimap-canvas {
          display: block; width: var(--minimap-w, 168px); height: var(--minimap-w, 168px);
          border-radius: 9px; touch-action: none; cursor: crosshair;
        }
        /* A narrow desktop window: the build and selection cards are
           already fighting over this row (the ribbon drops columns), so
           the chart is the one that gives ground. Compact screens don't
           get here — the card doesn't render there at all. */
        @media (max-width: 1200px) { #ui { --minimap-w: 128px; } }

        /* Floating touch actions: marquee select + grab-the-army. Fixed to
           the right edge over the map — the one part of a phone screen the
           HUD hasn't claimed. Hidden entirely on fine pointers. */
        .hud-touch {
          position: fixed;
          right: calc(10px + var(--safe-right));
          bottom: calc(0.38 * var(--screen-h));
          display: flex; flex-direction: column; gap: 8px;
          pointer-events: auto; z-index: 11;
        }
        #ui .hud-touch button {
          width: var(--touch-btn); height: var(--touch-btn); padding: 0;
          border-radius: 14px; font-size: 20px;
          display: grid; place-items: center;
          background: rgba(14, 16, 15, 0.72);
          -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px);
        }
        /* Deselect only means anything with something selected, but the
           column hangs from its bottom edge: letting the button come and
           go slid the two above it up and down the screen every time a
           tap landed on a soldier. It keeps its slot and goes invisible
           instead — the same thumb travel to Muster, always. */
        #ui .hud-touch button.reserved { visibility: hidden; }
        /* The map button's live face. The canvas fills the button and
           must not take its taps — the button is the control, the chart
           is its clothing. */
        #ui .hud-touch button.map-thumb { padding: 3px; overflow: hidden; }
        .map-thumb .minimap-canvas {
          display: block; width: 100%; height: 100%;
          border-radius: 10px; pointer-events: none;
        }
        /* A warning that knows a place makes the button beat until its
           toast dies — the chart is where "where?" gets answered, and a
           glanceable alarm is most of what a hidden minimap gives up.
           A glow, not a border tint: one pixel of red border was
           invisible on a 46px button over a busy map. */
        @keyframes minimap-alarm {
          0%, 100% { box-shadow: 0 0 0 0 rgba(214, 106, 80, 0); }
          50% { box-shadow: 0 0 12px 4px rgba(214, 106, 80, 0.7); }
        }
        #ui .hud-touch button.map-thumb.alarm {
          border-color: rgba(214, 106, 80, 0.95);
          animation: minimap-alarm 1.1s ease-in-out infinite;
        }
        /* The :hover twin outlives a tap: touch leaves the button stuck
           in :hover, and the coarse-pointer hover neutralizer would
           otherwise strip the armed state right as it is switched on. */
        #ui .hud-touch button.active,
        #ui .hud-touch button.active:hover {
          background: rgba(229, 196, 105, 0.35);
          border-color: #e5c469;
        }
        .hud-build-pill {
          pointer-events: auto; align-self: flex-start;
          padding: 10px 16px; font-weight: 600;
        }
        /* Desktop keeps the card in the bottom row beside the selection
           card, where it costs the map nothing it wasn't already costing.
           The scrim belongs to the sheet, so here there is none. */
        .build-scrim { display: none; }
        /* Placement is a mode, and a mode with no way out is a trap. A
           mouse leaves it with Esc or a right click; a finger has neither,
           so until this bar the only exit was finding somewhere the
           building actually fits — impossible for a mine with no mountain
           in sight. Touch pointers only: the desktop already has two. */
        .hud-placing {
          pointer-events: auto; min-width: 0;
          display: flex; align-items: center; gap: 10px;
          padding: 6px 6px 6px 14px;
        }
        .hud-placing .what {
          flex: 1 1 auto; min-width: 0;
          display: flex; align-items: center; gap: 8px;
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .hud-placing .what b { color: #e5c469; font-weight: 600; }
        #ui .hud-placing .cancel { flex: 0 0 auto; }
        /* Rendered under SHORT only (BuildTabs) — a phone sideways, or
           any window squashed as flat, which gets the same layout and
           the same answer. It has to be the pill to the eye as well as
           to the thumb, so it takes its whole face from the same two
           places the pill takes it (.panel, and #ui button) and states
           only what is left: the touch square, and a gap before the
           tabs begin. Nothing about weight or padding here on purpose —
           anything this sets that the pill doesn't is a way the two can
           come out different, and they have to be one button. */
        #ui .hud-tabs button.build-fold {
          margin-right: 8px;
          min-height: var(--touch-btn);
        }
        .hud-debug {
          width: 380px; max-height: calc(0.6 * var(--screen-h));
          overflow: auto; padding: 8px 10px;
          font-family: ui-monospace, monospace; font-size: 11px;
          text-align: left;
        }
        .hud-debug table { width: 100%; border-collapse: collapse; }
        .hud-debug td, .hud-debug th { padding: 1px 4px; text-align: left; }
        .hud-violations {
          padding: 6px 14px;
          border-color: rgba(214, 106, 80, 0.5); color: #f0b9a8; max-width: calc(0.7 * var(--screen-w));
        }
        .hud-festival { padding: 6px 12px; }
        .hud-toasts {
          display: flex; flex-direction: column; gap: 6px; align-items: flex-end;
        }
        .toast { padding: 7px 13px; }
        /* A toast that knows a place: click pans the camera there. */
        #ui .toast.clickable { cursor: pointer; border-color: rgba(214, 106, 80, 0.55); }
        #ui .toast.clickable:hover { border-color: rgba(214, 106, 80, 0.9); }
        /* A line of chat: the same card as a notice, told apart by its
           border — cool where an alarm's is warm — and set left like
           speech rather than centred like an announcement. Capped in
           width so a long line wraps into a card instead of a banner. */
        #ui .toast.chat {
          text-align: left; max-width: min(360px, calc(0.7 * var(--screen-w)));
          overflow-wrap: anywhere;
          border-color: rgba(120, 170, 214, 0.45);
        }
        .toast.chat b { color: #e5c469; font-weight: 600; margin-right: 4px; }
        /* The line being typed. It sits at the foot of the toasts, where
           the reply reads under what it answers, and is wide enough for a
           sentence without a scroll. */
        .hud-chat { padding: 5px 6px; width: min(360px, calc(0.7 * var(--screen-w))); }
        #ui .hud-chat input {
          box-sizing: border-box; width: 100%;
          font-family: inherit; font-size: 13px; color: #eceade;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 10px; padding: 6px 10px; outline: none;
        }
        #ui .hud-chat input:focus { border-color: rgba(120, 170, 214, 0.7); }
        #ui .hud-chat input::placeholder { color: rgba(236, 234, 222, 0.45); }
        /* Fixed rather than absolute: the briefing card uses this class
           too, and it renders from inside the left rail — an absolute
           inset: 0 would size it to that column instead of the screen. */
        .hud-end {
          position: fixed; inset: 0; display: grid; place-items: center;
          background: rgba(8, 10, 8, 0.6); pointer-events: auto;
          /* The match is over: nothing on the HUD, open sheet included,
             may sit on top of the card that says so. */
          z-index: 35;
        }
        /* Scrolls rather than spilling off a short screen: a won
           commission's six buttons fold into three rows, and a phone held
           sideways has under 400px to put them in. */
        .end-card {
          padding: 28px min(44px, calc(0.07 * var(--screen-w))) 30px;
          text-align: center;
          max-width: min(580px, calc(0.9 * var(--screen-w)));
          max-height: calc(var(--screen-h) - 24px);
          overflow-y: auto;
        }
        /* The choices at the foot of a card read as one row, and the
           gutter between them has to be a real number: the tags sit on
           their own source lines, so the markup leaves no space at all
           between two buttons, and a won campaign card offers five of
           them — continue, again, observe, save, watch — shoulder to
           shoulder.
           Side margins rather than a flex row on the card, because the
           buttons are the card's own children beside the copy, and it
           is inline flow that folds them onto a second line when the
           row outgrows the screen. The top margin clears the ledge of
           the row above. */
        .end-card button { margin: 20px 6px 0; }
        /* The "really leave?" card — a real <dialog>, so the browser does
           the modality itself: the page behind goes inert, focus is held
           to the two buttons, and the scrim is the ::backdrop. #ui's
           pointer-events:none inherits even into the top layer, so the
           card opts back in. */
        #ui dialog.confirm-card {
          pointer-events: auto;
          padding: 26px min(36px, calc(0.07 * var(--screen-w)));
          text-align: center;
          max-width: min(420px, calc(0.9 * var(--screen-w)));
        }
        .confirm-card::backdrop { background: rgba(8, 10, 8, 0.6); }
        .confirm-actions {
          display: flex; flex-wrap: wrap; gap: 14px; justify-content: center; margin-top: 22px;
        }

        /* ——— A board off the signpost ———
           The start screen's look, carried into the match for the cards
           that stop it: a plank of the sign's warm wood with its grain,
           and on it the signpost's own palette, lettering and chunky
           buttons (woodStyle.ts). The grain is fractal noise stretched
           along the board rather than the 3D sign's carved bump map.
           Border-box, so a card's max-width is the whole board and a
           phone keeps a margin either side. */
        #ui .wood-card {${WOOD_TOKENS}
          box-sizing: border-box;
          color: var(--parchment);
          font: 800 16px/1.4 'Nunito', system-ui, sans-serif;
          background:
            url("data:image/svg+xml,${WOOD_GRAIN}") center / 520px 260px,
            linear-gradient(#dba373, #c98659);
          border: 3px solid #8e4f31;
          border-radius: 18px;
          box-shadow:
            inset 0 3px 0 rgba(255, 236, 200, 0.35),
            inset 0 -6px 0 rgba(110, 52, 26, 0.35),
            0 6px 0 #6b3620,
            0 14px 34px rgba(0, 0, 0, 0.45);
        }
        #ui .wood-card h1 {${COMIC_LETTERING}
          margin: 0 0 10px;
          font-size: 34px;
          line-height: 1.05;
          letter-spacing: 0.01em;
        }
        #ui .wood-card p { margin: 0; text-shadow: var(--note-drop); }
        /* Gold is what the card is asking for; .stone marks the other
           ways out. The size of the signpost's small Play. */
        #ui .wood-card button {${CHUNKY_BIG}${CHUNKY_GOLD}
          min-height: 0;
          font: 400 22px/1.1 var(--comic), sans-serif;
          padding: 7px 20px 9px;
          border-radius: 16px;
        }
        #ui .wood-card button.stone {${CHUNKY_STONE}}
        ${chunkyButton('#ui .wood-card button')}
        /* Ink, not the lettering's cream: cream on the light wood is
           too faint to say where Enter lands. */
        #ui .wood-card button:focus-visible {
          outline: 3px solid var(--ink); outline-offset: 3px;
        }

        /* ——— Progressive layer ———
           One HUD, adapting to what the device can do. Desktop keeps
           everything above; these rules only add. */

        /* Touch pointers can't hit a 28px chip: grow every target to the
           44px guideline. Applies to tablets too, at any width. */
        @media (pointer: coarse) {
          /* Fatter cells for fat fingers — declared here rather than
             left to the buttons, so the ribbon's frame is still a
             number the layout knows before it draws anything. */
          #ui { --build-row: 44px; }
          #ui button { padding: 11px 15px; min-height: 44px; }
          #ui .hud-speed button { padding: 9px 14px; min-height: 44px; }
          #ui .hud-speed button.icon { width: 46px; height: 44px; }
          #ui .hud-tabs button:not(.build-fold) { padding: 9px 18px; min-height: 40px; }
          #ui .menu-close { min-height: 36px; padding: 4px 12px; }
          .hud-resources span.res { padding: 7px 10px; }
          /* Hover styling is meaningless without a hover cursor and just
             leaves buttons stuck in the hover state after a tap. */
          #ui button:hover:not(:disabled) {
            background: rgba(255, 255, 255, 0.06);
            border-color: rgba(255, 255, 255, 0.14);
          }
          #ui .hud-tabs button.active { background: #e5c469; color: #0e100f; }
          #ui .hud-speed button.active { background: #e5c469; color: #0e100f; }
          /* The :hover twin is what makes this stick: a tap leaves the
             button in :hover, and the neutralizer above outranks a bare
             .active — without the pair, a picked forge weapon never
             showed as selected on a touchscreen. */
          #ui button.active,
          #ui button.active:hover:not(:disabled) {
            background: rgba(229, 196, 105, 0.3);
            border-color: #e5c469;
          }
        }

        /* ——— A phone, whichever way up ———
           Everything below this line used to hang off one question,
           "is the window narrower than 760px?", and that question has
           a wrong answer for half the phones in service. Held
           sideways an iPhone 13 is 844x390 — wider than the gate and
           barely a third as tall — so it took the desktop layout on a
           screen with no room for one: no safe-area insets, no way to
           fold the build card away, and a tech sheet drawn 463px tall
           inside 390px of screen.
           So the rules come in three blocks now, and which block a
           rule belongs in is decided by what it is really for:
             · COMPACT — a small screen either way up. Insets, sheets,
               collapsible cards, scrolling instead of growing.
             · NARROW — upright. Things stack, because there is height
               to stack into and no width to share.
             · SHORT  — sideways. Things sit side by side and give up
               height, because that is the axis in short supply.
           The names are shared with the components that ask the same
           questions in JavaScript (see breakpoints.ts). */

        /* ——— COMPACT: a small screen, either way up ——— */
        @media ${COMPACT} {
          /* A little closer to the edges than the desktop's 12px: the
             screen is small and the margin is map. (The safe-area
             insets are in the base rules — every device that has them
             wants them, at every size.) */
          .hud-top, .hud-bottom {
            --hud-margin: 10px;
          }
          /* ——— The chrome's two controls are one pair ———
             A phone's speed control is a single button — one tap cycles
             play, fast, pause — and the ☰ beside it is a single button,
             so they take the same square as each other and as the thumb
             rail in the opposite corner. They did not: the ☰ asked for
             38 and got 38x38 with the coarse block's 44px tap floor
             stretching it, while the speed button wore a panel with
             padding and came out 60x56 beside it. Two lozenges, no two
             edges agreeing.
             The panel is what the speed button wears, so the panel is
             what gets sized, and the button fills it — border-box, so
             the number here is the whole thing including the border the
             ☰ counts inside its own. */
          #ui .hud-menu-btn {
            width: var(--touch-btn); height: var(--touch-btn);
          }
          /* And when it really is a cluster it still stands exactly as
             tall: the icon's own 44 (38 sideways) plus 3px of padding
             each side plus the border is --touch-btn either way up. A
             replay's row of controls is wider than the ☰ — it is more
             controls — but its top and foot are the ☰'s. */
          #ui .hud-speed { padding: 3px 6px; }
          /* .single — set by the component when the panel really is
             holding just the one button (see speedIsSingle). A replay
             puts a fog eye and a divider in beside it and a match puts
             the ping chip there, and then it is a cluster again and
             wants its padding back. */
          #ui .hud-speed.single {
            box-sizing: border-box; padding: 0;
            width: var(--touch-btn); height: var(--touch-btn);
            border-radius: 12px;
          }
          /* A hair inside the panel's own corner, so the gold of the
             active state doesn't square off the rounding it sits in. */
          #ui .hud-speed.single button.icon {
            width: 100%; height: 100%; border-radius: 11px;
          }

          /* The strip is the sheet's foot here, not its head, and it is
             full-bleed to it: the sheet's own 10px of padding is
             exactly what would otherwise stand between the Build button
             leading the strip and the place the pill it replaces was
             standing, and the whole point of that button is that it
             does not move. Negative margins rather than an unpadded
             sheet, because the ribbon above it still wants the padding.
             The panel under it is surface enough, so the strip's own
             dark backing goes. */
          .hud-tabs {
            align-self: stretch; align-items: center;
            margin: 0 -10px -10px; padding: 0;
            background: transparent; border-radius: 0;
          }
          /* Room for every control on the strip. Measured when there
             were four tabs: at the coarse block's 18px they and Build
             came to 407px of a 373px screen upright and the last tab
             hung off the end. Three tabs clear that width even at the
             coarse padding, but the tighter one is what leaves a fourth
             room to come back. */
          #ui .hud-tabs button:not(.build-fold) { padding: 9px 12px; }
          /* pan-x as well as pan-y, and this is the line the swipe
             lives or dies on: touch-action narrows as it descends, so
             a lone pan-y here would have the browser refuse every
             horizontal drag inside the ribbon before scroll-snap ever
             got a say — the buildings would scroll up and down and the
             tabs would only ever change by tapping one. Both axes are
             named rather than left at auto, which is what this rule was
             always for: a pinch or a double-tap zoom on the HUD is not
             a gesture anybody meant. */
          .hud-build .hud-items {
            width: auto;
            touch-action: pan-x pan-y;
            overscroll-behavior: contain;
            -webkit-overflow-scrolling: touch;
          }
          /* The ☰ menu opens downward from the top corner, and on a
             short screen its own height ran off the bottom — with Quit
             on the end of it, so a landscape phone had no way to leave
             a match at all. It gives up height to the window and
             scrolls.
             A share of the window rather than a subtraction from it:
             the menu hangs under the chrome cluster, and how far down
             that starts depends on how many rows the goods strip took.
             Those numbers were measured against the full thirteen-good
             strip (96px sideways, 126px upright); the strip is seven
             chips now — the rest moved to the EconomyPanel — so 58%
             clears the deeper case with more room than it was cut
             for, and it stays as the safe bound. --screen-h is the
             small viewport height, not the dynamic one: an open menu
             must not resize under the thumb as the URL bar comes and
             goes. */
          .hud-menu {
            box-sizing: border-box;
            max-height: min(calc(0.58 * var(--screen-h)), 340px);
            overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y;
          }
          /* .tech-panel's sheet layout lives in TechTreePanel's own <style>:
             that component renders later, so rules here lost the tie and
             a stale max-height silently capped the sheet. */
          .hud-debug { display: none; } /* desktop-only diagnostics */

          /* "…Silver Mine" on the Build pill is what the placing bar
             standing beside it already says in full — the bar is a
             phone's only way out of placement, so the two are never
             apart here. Saying it twice is also what tipped the upright
             row over its width: pill plus thumb rail came to 395px of a
             370px line, and the rail wrapped underneath for exactly as
             long as a building was in hand. Build is all the pill needs
             to say while the bar is there to say the rest. The strip's
             twin is the same button (see BuildToggle) and wants the same
             silence — it only ever stands here, inside COMPACT. */
          .hud-build-pill .cost, .build-fold .cost { display: none; }

          /* Squared with whatever shares its row, both ways. The pill's
             own flex-start is a desktop rule; on a phone it hung the
             pill from the top of a row 8px taller than itself upright,
             and 14px above the placing bar's foot sideways. And the
             coarse-pointer 44px floor is the tap-target minimum, not a
             size that agrees with anything — beside a rail of 52px
             squares the pill read as the odd one out, so it takes the
             rail's own number. */
          #ui .hud-build-pill { align-self: flex-end; min-height: var(--touch-btn); }

          /* ——— The minimap is a sheet here, never a card ———
             A phone has no corner to spare: upright, the bottom is a
             full-width column; sideways, height is the whole budget.
             So the chart costs the screen nothing while closed — one
             button in the thumb rail — and takes the middle of it while
             open, the way the build menu does sideways. A tap on the
             chart glides the camera there and the sheet dismisses
             itself: the place it just showed you is what you came for.
             Bottom-anchored because the button that opened it is at the
             bottom, and sized by the tighter axis so both orientations
             get the same square. */
          /* The dim lives on the scrim, not on a sheet shadow: the sheet
             wears .panel, and #ui .panel's own shadow outranks a bare
             class here — a spread scrim declared on the sheet silently
             lost that fight and the world stayed full bright behind an
             open chart. The scrim is nobody's panel, so nothing contests
             it. */
          .minimap-scrim {
            position: fixed; inset: 0; pointer-events: auto; z-index: 19;
            background: rgba(6, 8, 7, 0.5);
          }
          /* #ui-prefixed to outrank #ui .panel's glass: the chart's own
             frame should be opaque, not the map showing through a chart
             of itself. */
          #ui .hud-minimap-sheet {
            position: fixed; z-index: 20;
            bottom: calc(var(--hud-margin) + var(--safe-bottom));
            left: 50%; transform: translateX(-50%);
            padding: 8px; pointer-events: auto;
            background: rgba(11, 13, 12, 0.97);
          }
          .hud-minimap-sheet .minimap-canvas {
            display: block;
            /* --screen-h, like every other sheet: it is the small
               viewport height, so the chart does not resize under the
               finger as the URL bar goes. */
            width: min(calc(0.78 * var(--screen-w)), calc(0.58 * var(--screen-h)), 340px);
            height: auto; aspect-ratio: 1;
            border-radius: 9px; touch-action: none;
          }
          /* Over the chart's corner rather than on a header row: a
             header is a row of height, and sideways there is none to
             give. The tap that matters most — anywhere on the map —
             closes the sheet too, so this is the way out for a player
             who only came to look. */
          #ui .hud-minimap-sheet .minimap-close {
            position: absolute; top: 14px; right: 14px;
            width: 38px; height: 38px; min-height: 0; padding: 0;
            display: grid; place-items: center;
            background: rgba(14, 16, 15, 0.75);
          }
        }

        /* ——— NARROW: held upright ——— */
        @media ${NARROW} {
          /* One column: resources, then the chrome under them, then the
             rails under both. Goods are what you glance at, and a strip
             that wraps to three rows pushes the rest down rather than
             landing on it. */
          .hud-top {
            grid-template-columns: minmax(0, 1fr);
            grid-template-rows: auto auto minmax(0, 1fr);
          }
          .hud-resources { grid-column: 1; grid-row: 1; justify-content: flex-start; }
          .hud-chrome { grid-column: 1; grid-row: 2; justify-self: end; }
          .hud-rails {
            grid-column: 1; grid-row: 3;
            display: flex; flex-direction: column; gap: 6px;
          }
          /* Three lanes need three lanes' worth of screen, and a phone
             has one. They become a single column instead — same order,
             same growth downward, and the toast that used to land on
             the objectives checklist now queues behind it. Relative
             rather than static so the right lane keeps its z-index. */
          .hud-rail { position: relative; top: auto; left: auto; right: auto; transform: none; }
          .hud-rail.center { align-items: flex-start; }
          /* Full width now, so the goods wrap onto a second row instead of
             running off the edge — nothing is hidden and there's no
             invisible scroll to discover. */
          .hud-resources > .strip {
            width: 100%;
            flex-wrap: wrap;
            justify-content: flex-start;
            row-gap: 2px;
          }
          .hud-resources span.res { flex: 0 0 auto; padding: 4px 8px; font-size: 13px; }

          /* A stack of full-width cards standing on one row of controls.
             The thumb rail and the Build pill are each a single row of
             buttons, and giving them a line apiece spent a band of map
             to say on two lines what one line says — with the pill left
             and the rail right, so nothing in the corner of the screen
             agreed with anything else in it.
             Wrap and order rather than new markup: the cards each claim
             a whole line, the two controls fall in together beneath
             them, and flex-end levels their bottom edges against the
             same margin the cards sit on. */
          .hud-bottom { flex-flow: row wrap; align-items: flex-end; gap: 8px; }
          /* border-box, because #ui is otherwise content-box: a stacked
             column got its width from align-items:stretch, which sizes
             the border box, and a wrapped row gets it from a basis,
             which sizes the content box. On the default the build
             card's own padding and border landed outside the margin and
             sliced the Woodcutter's price off the right edge. */
          .hud-bottom > .hud-placing,
          .hud-bottom > .hud-build,
          .hud-bottom > .hud-selection { box-sizing: border-box; flex: 1 0 100%; }
          .hud-selection { margin-left: 0; width: auto; }
          /* Not both cards at once. The open build card is a quarter of
             the screen and its strip a line more, and a castle's card
             under it — repair, hire, a five-slot queue, the stock line —
             is most of what is left: together they stood on the goods
             strip with no map between. Sideways the sheet already
             covers the selection card for as long as the menu is open,
             on the argument that nothing else on the HUD matters while
             you are picking a building. The same argument holds upright,
             so the selection card stands down until the menu folds — the
             pick itself folds it (place()), and the card is back for the
             placing bar. Hidden, not unmounted: the card keeps whatever
             it was showing. */
          .hud-bottom.build-open > .hud-selection { display: none; }
          /* The thumb rail joins the flow instead of floating over it.
             Fixed at 38vh it was a guess about how tall the cards would
             be, and a barracks with touch-sized buttons is 370px of
             card — the rail's ✕ ended up inside it. In the flow it
             cannot be wrong: it rides up when the cards above it grow.
             Laid across rather than down, because a column of three
             would be a third of the stack. */
          .hud-touch {
            position: static; flex-direction: row;
            margin-left: auto;
          }
          /* The card is the screen's width here, so the grid takes it
             all and fits however many cells it holds — two on a phone,
             three on a tablet. The frame is a share of the screen
             rather than a count of cells, and it is still one number
             on every tab. */
          .hud-build .hud-items { height: calc(0.26 * var(--screen-h)); }
        }

        /* ——— SHORT: held sideways ———
           Width is what this screen has and height is what it hasn't,
           so the cards sit side by side and every one of them is
           capped: what does not fit scrolls inside its own card
           instead of growing up over the map. Nothing here may depend
           on the window being narrow — an iPhone 15 Pro Max is 932px
           across in this orientation. */
        @media ${SHORT} {
          /* The goods strip is read at a glance and never touched, so
             it is the one thing that can afford to be small. */
          .hud-resources > .strip { padding: 3px 6px; }
          .hud-resources span.res {
            padding: 2px 7px; font-size: 12.5px;
            --res-gap: 2px; --res-slot: 2.5ch;
          }
          #ui .hud-speed button.icon { width: 42px; height: 38px; }
          #ui .hud-speed button { min-height: 38px; }

          /* The whole bottom row, capped. --hud-bottom-h is the number
             the cards inside it are cut to fit, and it is deliberately
             a share of the window rather than a count of rows: whatever
             is in these cards, together they get this much of the
             screen and the map keeps the rest. --screen-h rather than
             52vh so that both corrections apply at once: the browser's
             own bars are already discounted from it (a phone still
             showing its URL bar has less screen than vh admits, and the
             cards would take the difference out of the map), and so is
             the interface scale. */
          #ui { --hud-bottom-h: min(calc(0.52 * var(--screen-h)), 250px); }
          /* One row, and it does not wrap. A landscape phone is inside
             both blocks — 667x375 is narrow and short at once — so the
             line break the upright rules hand the cards has to be
             undone here, not just the direction. (The controls need no
             undoing: they are markup, not order, and the upright markup
             only answers to a screen that is narrow and tall.) */
          .hud-bottom {
            flex-flow: row nowrap; align-items: flex-end;
            max-height: var(--hud-bottom-h); gap: 8px;
            /* The right margin is the rail's now: it stands down the
               edge here (below), and a column on the right and a
               selection card on the right want the same corner. The
               cards stop short of it rather than the rail floating over
               them — floating is what put the ✕ on a building's health
               the last time these two shared a corner. */
            right: calc(
              var(--hud-margin) + var(--safe-right) + var(--touch-btn) + 10px
            );
          }
          .hud-bottom > .hud-placing,
          .hud-bottom > .hud-build { flex: 0 1 auto; }
          .hud-bottom > .hud-selection { flex: 0 0 auto; }
          /* The same length again on the children, not 100%: a
             percentage max-height resolves against a parent's height,
             and this parent has only a max-height, so the percentage
             would come out as no limit at all — which is exactly how a
             369px selection card ended up standing on a 375px screen. */
          /* The two exclusions are the two that have left the row: the
             build menu is a sheet at this size and the thumb rail is a
             fixed column down the edge, and capping either to the row's
             height puts back exactly the limit it left to escape. The
             rail showed what that costs — four buttons want 204px, the
             cap on a 360px screen is 187, and the column being anchored
             at its foot pushed the overflow downward: Muster hung three
             pixels off the bottom of the screen. */
          .hud-bottom > *:not(.hud-build):not(.hud-touch) {
            /* border-box, because #ui is otherwise content-box: on the
               default the cap leaves out the card's own padding and
               border, and the selection card stood 26px taller than
               the frame that was supposed to be holding it. */
            box-sizing: border-box;
            min-height: 0; max-height: var(--hud-bottom-h);
          }
          /* Nearly the desktop card, because its contents were drawn to
             a 430px frame — the training queue's three columns, the
             priced build cells — and a card much under that starts
             slicing them. Half the window is the floor it may not pass,
             so the build card beside it always has a column to draw in. */
          .hud-selection {
            width: min(var(--sel-w), 46%);
            overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y;
          }
          /* ——— The build menu is a sheet here, not a card ———
             Sharing the bottom row is what a desktop can afford. On a
             phone held sideways the same card was a third of the screen
             for as long as it was open — and open is precisely when you
             are looking at the ground to decide where a thing goes. The
             one place it does not have to compete for is the moment it
             is being read: nothing else on the HUD matters while you are
             picking a building.
             So it leaves the row and covers the map, the way the tech
             tree already does at this size, and it is gone again the
             instant a building is picked (place() folds it) or the scrim
             is tapped. What the map pays is a third of the screen for as
             long as the menu is open, instead of a third of every minute
             it is left open — and the cells get room to be tapped
             properly on the way. Same markup throughout: this is the
             card, moved. */
          .hud-build {
            position: fixed;
            bottom: calc(var(--hud-margin) + var(--safe-bottom));
            right: calc(var(--hud-margin) + var(--safe-right));
            left: calc(var(--hud-margin) + var(--safe-left));
            z-index: 20;
            /* As tall as the ribbon needs and no taller — the cells a tab
               actually holds, not the rows the bottom card always
               reserved whether or not anything stood in them. Past the
               cap the ribbon scrolls, which is what it does on the
               shortest screens.
               The top edge stays auto for that: pinning both edges would
               stretch the sheet to fill, which is how the old card came
               to be mostly empty. It grows upward from the bottom
               instead, because that is where the Build pill that opened
               it stands and where the thumb already is — a menu that
               answers a bottom-left tap by appearing at the top of the
               screen is a menu you have to go and find.
               The ceiling is the goods strip: the one readout that has
               to stay legible while you spend what it counts. */
            top: auto;
            max-height: calc(var(--screen-h) - 76px - var(--hud-margin) - var(--safe-top) - var(--safe-bottom));
            /* Opaque, unlike the cards: at 0.72 the map beneath showed
               through a full-screen panel and the prices became unreadable.
               The spread shadow is what dims the world behind it. */
            background: rgba(11, 13, 12, 0.97);
            box-shadow: 0 0 0 100vmax rgba(6, 8, 7, 0.5);
          }
          .build-scrim {
            display: block; position: fixed; inset: 0;
            pointer-events: auto; z-index: 19;
          }
          /* The ribbon is as many rows as its tabs need, not a declared
             two: here the sheet is the width of the screen and a tab is
             one or two rows of it, so the frame is measured rather than
             counted. Only a ribbon that outgrows the sheet's cap
             scrolls.
             Measured across all three tabs, which is the one thing the
             swipe changed: the pages stand in a row and stretch to the
             tallest of them, so the sheet is Arms' height on every tab
             and Village carries an empty row it did not use to. That is
             the price of the gesture and it is the right way round —
             the alternative is a sheet that grows and shrinks under the
             finger mid-swipe, with the buildings sliding vertically
             while they slide horizontally and the fold button walking
             up and down the screen as they do. */
          .hud-build .hud-items { flex: 0 1 auto; min-height: 0; height: auto; }
          /* Down the right edge, not across the band above the cards.
             Across was a way of clearing them — a column of four is
             208px and the band between the goods strip and the cards is
             barely a hundred — but it left the buttons stranded in the
             middle of the screen agreeing with nothing, and a rail read
             as a rail in neither orientation. Sideways there is width to
             spare and height to count, so the column takes the width:
             it hangs from the bottom margin like the upright row hangs
             from the right one, in the corner the thumb curls around,
             and the cards give up the strip it stands in rather than
             passing under it.
             position: fixed is restated because the upright block sets
             static and an iPhone SE sideways — 667x375 — is inside both
             of them. It kept the static, sat in the row as a flex item,
             and the two lengths below did nothing on the very phone
             they were measured for. */
          .hud-touch {
            position: fixed; flex-direction: column;
            bottom: calc(var(--hud-margin) + var(--safe-bottom));
            right: calc(var(--hud-margin) + var(--safe-right));
          }
          #ui { --touch-btn: 46px; }
          #ui .hud-touch button { border-radius: 12px; }
          /* Seven full-size rows do not fit in 58% of a 390px screen
             whatever we do — but at desktop sizing only three of them
             did, and Quit was never one. */
          #ui .hud-menu button { min-height: 36px; padding: 7px 13px; }
          /* The transient lanes get the band between the strips and the
             cards, and no more of it. A run of toasts is welcome to
             overlay the map; the objectives checklist standing on the
             build card is not. */
          .hud-rails { overflow: hidden; }
        }
      `}</style>

      <div class="hud-top">
        <div
          ref={resourcesEl}
          class="hud-resources"
          onPointerEnter={e => peek(e, true)}
          onPointerLeave={e => peek(e, false)}
          onPointerDown={pressStrip}
          onClick={tapStrip}
        >
          <div
            ref={stripEl}
            class="strip panel"
            classList={{unfolded: ledgerOpen()}}
            // Hidden behind the sheet while unfolded: out of the tab
            // order and the accessibility tree, not just faded.
            inert={ledgerOpen()}
          >
            <For each={stripGoods()}>
              {good => (
                <span
                  class="res good"
                  classList={{has: (stock()[good] ?? 0) > 0}}
                  {...tooltip(() => <GoodTip good={good} />)}
                >
                  <GoodIcon good={good} />{' '}
                  <span class="num">{stock()[good] ?? 0}</span>
                </span>
              )}
            </For>
            <PopChip />
            <LedgerChip ref={el => (stripChip = el)} />
          </div>
          <Show when={docked()}>
            <LedgerSheet
              open={ledgerOpen()}
              strip={stripEl}
              head={
                <>
                  <PopChip />
                  <LedgerChip ref={el => (sheetChip = el)} />
                </>
              }
            />
          </Show>
        </div>

        <div class="hud-chrome">
          {/* The speed cluster comes first and the ☰ last: in a
          right-anchored row that pins the menu button to the corner
          and lets the chips beside it grow away into open sky. The
          year's dial stands outside the cluster, before it: time as
          it passes beside how fast it runs, and still there when a
          bad connection takes the cluster away. */}
          <SeasonDial source={props.season} />
          <Show when={!netMode() || netStatus()?.state === NetState.ok}>
            <div class="hud-speed panel" classList={{single: speedIsSingle()}}>
              <Show when={netMode() && netStatus()?.state === NetState.ok}>
                <span
                  class="net-chip"
                  {...tooltip(() => (
                    <TextTip
                      title="Connection"
                      body="Round-trip to the relay and prediction lead."
                    />
                  ))}
                >
                  ⇄{' '}
                  <span class="num">
                    {(netStatus() as {rttMs: number}).rttMs}
                  </span>
                  ms
                </span>
              </Show>
              <Show when={!netMode()}>
                <Show when={replayMode()}>
                  <span
                    class="net-chip"
                    {...tooltip(() => (
                      <TextTip
                        title="Replay"
                        body="Watching a recording. Orders have no effect."
                      />
                    ))}
                  >
                    Replay
                  </span>
                  {/* Whose village the HUD is about — the strip, the wants,
                      the tree, the warnings. Follows the pointer (pick a
                      rival's hut and it is his) and clicks through the
                      seats by hand. See viewerId in the store. */}
                  <button
                    class="seat-chip"
                    {...tooltip(() => (
                      <TextTip
                        title="Watching as"
                        body="The seat the goods strip, tech tree, warnings and fog follow. Click here for the next seat."
                      />
                    ))}
                    onClick={cycleSeat}
                  >
                    {seatLabel()}
                  </button>
                  {/* The recording is a finished match, so lifting the fog is
                spectating rather than cheating — the live game keeps this
                behind the admin panel. Render-only: playback is unchanged. */}
                  <button
                    class="icon"
                    classList={{active: !fogEnabled()}}
                    {...tooltip(() => (
                      <TextTip
                        title={
                          fogEnabled() ? 'Reveal the valley' : 'Fog of war'
                        }
                        body={
                          (fogEnabled()
                            ? 'Fog of war off: the whole map, rivals and all.'
                            : 'Fog of war on: only what this seat has seen.') +
                          (hasKeyboard() ? ' (F)' : '')
                        }
                      />
                    ))}
                    onClick={() => setFogEnabled(!fogEnabled())}
                  >
                    {fogEnabled() ? <EyeOffIcon /> : <EyeIcon />}
                  </button>
                  <span class="div"></span>
                </Show>
                <Show
                  when={isCompact()}
                  fallback={
                    <For each={speeds()}>
                      {s => (
                        <button
                          class="icon"
                          classList={{active: speed() === s.value}}
                          {...tooltip(() => (
                            <TextTip title={s.label} body={gearBody(s.hint)} />
                          ))}
                          onClick={() => props.onSpeed(s.value)}
                        >
                          <s.icon />
                        </button>
                      )}
                    </For>
                  }
                >
                  {/* One thumb, one button: each tap steps play -> fast -> pause.
                The icon shows the state you are in, gold when time is not
                running normally. */}
                  <button
                    class="icon"
                    classList={{active: speed() !== 1}}
                    {...tooltip(() => (
                      <TextTip
                        title={
                          speeds().find(s => s.value === speed())?.label ??
                          'Speed'
                        }
                        body={
                          'Taps cycle play, fast forward, pause.' +
                          (hasKeyboard() ? ' ' + GEAR_KEYS : '')
                        }
                      />
                    ))}
                    onClick={() => {
                      const order = replayMode()
                        ? [1, 3, REPLAY_SPEED.value, 0]
                        : [1, 3, 0];
                      const next =
                        order[(order.indexOf(speed()) + 1) % order.length]!;
                      props.onSpeed(next);
                    }}
                  >
                    {(() => {
                      const s =
                        speeds().find(x => x.value === speed()) ?? SPEEDS[1]!;
                      return <s.icon />;
                    })()}
                  </button>
                </Show>
              </Show>
            </div>
          </Show>
          <button
            class="hud-menu-btn panel"
            classList={{active: menuOpen()}}
            {...tooltip(() => (
              <TextTip title="Menu" body="Save, load, or leave the village." />
            ))}
            onClick={() => setMenuOpen(!menuOpen())}
          >
            ☰
          </button>
        </div>

        {/* Row two of the top grid: everything that comes and goes.
          It begins wherever the strip and the chrome above it
          happened to end, so a goods strip that wraps pushes the
          rails down instead of being drawn through by them. */}
        <div class="hud-rails">
          {/* Left rail: the standing account of who you are and how the
            machinery under the match is doing. */}
          <div class="hud-rail left">
            <MissionPanel onSpeed={props.onSpeed} />
          </div>

          {/* Centre rail, under the goods strip: what the village is busy
            with, and what has gone wrong. Ordered by how long each stays
            — a study runs for minutes, a broken connection is meant to
            be read and gone. */}
          <div class="hud-rail center">
            <Show when={techs().active}>
              {a => (
                // The chip has room for a name and a bar; WHICH loads are
                // still on the road is the thing a bar cannot say, so the
                // tip says it good by good (StudyTip).
                <button
                  class="research-chip panel"
                  {...tooltip(() => <StudyTip study={a()} />)}
                  onClick={() => setTechPanelOpen(true)}
                >
                  {/* The whole order, not half of it: ticksLeft does not
                      move until the bill is in, so a chip keyed to it sat
                      dead at nothing for the length of the haul — the one
                      stretch a player most wants told about. The haul is
                      the first half of this fill and the reading the
                      second (studyProgress01). */}
                  <span
                    class="fill"
                    style={{
                      width: `${Math.round(studyProgress01(a()) * 100)}%`,
                    }}
                  />
                  <span class="label">⚗ {techName(a().tech)}</span>
                </button>
              )}
            </Show>
            <Show when={techs().festivalTicksLeft > 0}>
              <div class="hud-festival panel">
                Festival! Everyone works and fights faster,{' '}
                {Math.ceil(techs().festivalTicksLeft / TICKS_PER_SECOND)}s left
              </div>
            </Show>
            {/* Posts standing open for tools. In the rail, not the strip,
              for the research chip's reason: a want coming and going
              must not shunt the goods sideways. Click opens the ledger. */}
            <Show when={Object.keys(toolWants()).length > 0}>
              <button
                class="hud-toolwants panel"
                {...tooltip(() => (
                  <TextTip
                    title="Posts want tools"
                    body="Posts waiting on a tool, and sites waiting on a hammer."
                  />
                ))}
                onClick={() => setEconomyPanelOpen(true)}
              >
                wants{' '}
                <For each={goodEntries(toolWants())}>
                  {([good, n]) => (
                    <span class="tw">
                      <GoodIcon good={good} size={12} />{' '}
                      <span class="num">{n}</span>
                    </span>
                  )}
                </For>
              </button>
            </Show>
            <Show
              when={netMode() && netStatus()?.state === NetState.disconnected}
            >
              <div class="hud-nettrouble panel">
                Connection to the server lost. Reconnecting, and your seat is
                held even through a server restart.
              </div>
            </Show>
            <Show when={invariantViolations().length > 0}>
              <div class="hud-violations panel">
                {invariantViolations().length} invariant violation(s). See
                console.
              </div>
            </Show>
          </div>

          {/* Right rail, under the chrome it must not cover: notices, then
            the diagnostics table dev builds open. */}
          <div class="hud-rail right">
            <div class="hud-toasts">
              <For each={toasts()}>
                {t => (
                  <div
                    class="panel toast"
                    classList={{
                      clickable: !!t.focus,
                      chat: t.from !== undefined,
                    }}
                    onClick={() => {
                      if (!t.focus) return;
                      props.onFocus(t.focus.x, t.focus.y);
                      dismissToast(t.id);
                    }}
                  >
                    <Show when={t.from !== undefined}>
                      <b>{t.from}:</b>
                    </Show>
                    {t.text}
                  </div>
                )}
              </For>
            </div>
            <Show when={chatOpen()}>
              <div class="panel hud-chat">
                <input
                  type="text"
                  placeholder="Say to everyone…"
                  aria-label="Say to everyone"
                  // The browser's cap counts UTF-16 units where the wire's
                  // counts code points, so a line of emoji stops a little
                  // short of the limit — never past it. Kept anyway: the
                  // field refusing the 201st character beats the sanitizer
                  // cutting a sent line down in silence.
                  maxLength={MAX_CHAT_CHARS}
                  autocomplete="off"
                  spellcheck={false}
                  // Focus once it is in the document — the Enter that
                  // opened the line has already been handled by then, so
                  // the field never sees it as a send. Unless the line
                  // has already gone (the match tore down under it):
                  // focusing a node nobody can see is at best a no-op.
                  ref={el =>
                    queueMicrotask(() => {
                      if (el.isConnected) el.focus();
                    })
                  }
                  // Enter sends, Esc drops — read off the key itself
                  // rather than a form's implicit submit, which needs the
                  // keypress a synthetic or IME-mediated Enter may not
                  // bring. Not mid-composition: the Enter that commits a
                  // kana candidate is the IME's, not ours.
                  onKeyDown={e => {
                    if (e.isComposing) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      sendChat(e.currentTarget);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setChatOpen(false);
                    }
                  }}
                  // A click on the map takes the keyboard back for the
                  // game; the half-typed line goes with it, the way an
                  // RTS chat box drops when you look away from it.
                  onBlur={() => setChatOpen(false)}
                />
              </div>
            </Show>
            <Show when={debugOpen()}>
              <div class="hud-debug panel">
                <b>jobs ({debugJobs().length})</b>
                <table>
                  <thead>
                    <tr>
                      <th>id</th>
                      <th>good</th>
                      <th>route</th>
                      <th>pri</th>
                      <th>phase</th>
                      <th>serf</th>
                      <th>age</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={debugJobs()}>
                      {j => (
                        <tr>
                          <td>{j.id}</td>
                          <td>
                            {goodName(j.good)}
                            {j.count !== undefined ? ` ×${j.count}` : ''}
                          </td>
                          <td>
                            {j.from}→{j.to}
                          </td>
                          <td>{j.priority}</td>
                          <td>{HAUL_PHASE_LABEL[j.phase]}</td>
                          <td>{j.serfId ?? '—'}</td>
                          <td>{j.age}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            </Show>
          </div>

          <Show when={menuOpen()}>
            <div class="hud-menu panel">
              <div class="menu-head">
                <span>Menu</span>
                <button class="menu-close" onClick={() => setMenuOpen(false)}>
                  ✕
                </button>
              </div>
              {/* Everything the local disk is party to, under one gate:
                only a solo game's world is this device's to write down or
                to put back. A match lives on the server and a replay is
                already a recording. */}
              <Show when={isSolo()}>
                <button
                  onClick={() => {
                    props.onSave();
                    setMenuOpen(false);
                  }}
                >
                  Save village
                </button>
                {/* Any time in a solo match: the log runs from boot, so a
                  mid-match save records everything up to this moment and
                  playback pauses there. Multiplayer still records on the
                  server, which only hands the log out once the match is
                  decided — its button lives on the end card. */}
                <button
                  onClick={() => {
                    props.onSaveReplay();
                    setMenuOpen(false);
                  }}
                >
                  Save replay
                </button>
                <button
                  disabled={lastSave() === null}
                  title={
                    lastSave() !== null
                      ? `Saved ${lastSave()!}`
                      : 'Nothing saved on this device yet'
                  }
                  onClick={() => {
                    // Asked again here rather than taken from the signal
                    // above: that name is as old as the last time this menu
                    // opened, and loading a file another tab has deleted
                    // since takes the running match down to the fatal card.
                    // One OPFS read is nothing beside the world about to be
                    // read off it.
                    void latestSaveName().then(name => {
                      setLastSave(name);
                      if (name === null) return;
                      // The save's name is the whole address, like a
                      // replay's: the world lives in OPFS, and a reload of
                      // this URL comes back into the same village. force
                      // because loading the save this match already booted
                      // from is the same URL, and the router would otherwise
                      // call it the screen it is already on.
                      goto('?load=' + encodeURIComponent(name), {force: true});
                    });
                  }}
                >
                  Load last save
                </button>
              </Show>
              <Show when={fs.offerable()}>
                <button
                  aria-pressed={fs.active()}
                  // A chord rather than a letter, so it cannot be bolded
                  // into the label the way B and H are — see
                  // bindFullscreenKey for why fullscreen is the one
                  // shortcut here that spends no letter.
                  title={
                    (fs.active() ? 'Leave full screen' : 'Fill the screen') +
                    (hasKeyboard() ? ' (Alt+Enter)' : '')
                  }
                  onClick={() => {
                    fs.toggle();
                    setMenuOpen(false);
                  }}
                >
                  {fs.active() ? 'Exit full screen' : 'Full screen'}
                </button>
              </Show>
              <div class="menu-sound">
                <button
                  class="menu-mute"
                  aria-pressed={muted()}
                  // M only mutes while nothing is selected — with a squad
                  // standing it is the move order. Advertising a key that
                  // would march the army instead is worse than no hint.
                  title={
                    (muted() ? 'Sound off' : 'Sound on') +
                    (hasKeyboard() && nothingSelected() ? ' (M)' : '')
                  }
                  onClick={() => toggleMuted()}
                >
                  {muted() ? <SpeakerOffIcon /> : <SpeakerIcon />}
                </button>
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={volume()}
                  disabled={muted()}
                  aria-label="Sound volume"
                  onInput={e => setVolumePref(Number(e.currentTarget.value))}
                  onChange={() => play('uiClick')}
                />
              </div>
              <button
                onClick={() => {
                  // In a match the world lives on (solo: gone unless saved;
                  // multiplayer: the room plays on and the seat token can
                  // rejoin) — but the player is leaving either way, so ask.
                  // Asked by our own card, not confirm(): the browser climbs
                  // out of fullscreen to show a native dialog.
                  setQuitConfirm(true);
                }}
              >
                Quit to menu
              </button>
            </div>
          </Show>
        </div>
      </div>

      {/* .build-open — the card is unfolded. Upright, the stylesheet
          takes the selection card out of the stack while it is (see the
          NARROW block); markup says so rather than a :has() on the
          card, for the reasons speedIsSingle gives. */}
      <div class="hud-bottom" classList={{'build-open': buildOpen()}}>
        {/* Upright, the cards stack and these two stand on the last line
            of them; every other shape lays the row out in a line and the
            rail floats clear of it above. Rendered from one end of the row
            or the other rather than placed once and moved with a CSS
            `order`, so what a screen reader walks is the order it is
            looking at. Only ever one of the two calls renders. */}
        <Show when={!isUpright()}>
          <BottomControls />
        </Show>

        <Show when={hasThumb() && !replayMode() && placing()}>
          {type => (
            <div class="hud-placing panel">
              <span class="what">
                <MalletIcon /> Tap the map to place{' '}
                <b>{buildingName(type())}</b>
              </span>
              <button class="cancel" onClick={() => place(null)}>
                ✕ Cancel{hasKeyboard() ? ' (Esc)' : ''}
              </button>
            </div>
          )}
        </Show>

        {/* A replay takes no orders, so it offers no build card: the map
            and the goods strip are the whole story. The pill this folds
            down to lives in BottomControls, at the foot of the row —
            never both. */}
        <Show when={buildVisible() && !replayMode()}>
          {/* The sheet's backstop, and only ever a sheet's: #ui is
              pointer-events:none, so without something taking the taps a
              finger aimed beside the open menu would land on the map and
              order the selection somewhere. Rendered always, shown only
              where the card becomes a sheet (the CSS below).
              Click and nothing else. Closing on touchstart as well looked
              like belt and braces and was the very hole this is here to
              plug: the scrim unmounts under the finger, and what the map
              then receives is a pointerup it never saw a pointerdown for
              — plus the compatibility mousedown/mouseup/click behind it —
              because the element that would have taken them is gone by
              the time they are dispatched. Waiting for the click leaves
              the scrim standing until every event of that tap has been
              delivered to it. */}
          <div
            class="build-scrim"
            aria-hidden="true"
            onClick={() => setBuildOpen(false)}
          />
          <div class="hud-build panel" classList={{chording: buildChord()}}>
            {/* The card's own name, which it never needed until it had a
                shortcut to teach. Keyboard only — with nothing to press,
                a header saying "Build" over the build card is furniture. */}
            <Show when={hasKeyboard()}>
              <div class="build-head">
                {/* Wrapped, because this row is a flex container: bare, the
                    gold B and the "uild" after it are two flex items and
                    the row's gap opens up inside the word. */}
                <span>
                  <Key label="Build" k="B" />
                </span>
                <span class="chord-hint">
                  {buildChord() ? 'now a letter…' : 'then a letter'}
                </span>
              </div>
            </Show>
            {/* Head of the card on a desktop, foot of the sheet on a
                phone — see BuildTabs. Only one of the two renders. */}
            <Show when={!isCompact()}>
              <BuildTabs />
            </Show>
            <BuildRibbon />
            <Show when={isCompact()}>
              <BuildTabs />
            </Show>
          </div>
        </Show>

        <SelectionPanel
          onTrain={props.onTrain}
          onCancelTrain={props.onCancelTrain}
          onHire={props.onHire}
          onCancelHire={props.onCancelHire}
          onDeselect={props.onDeselect}
          onPickUnit={props.onPickUnit}
          onArmOrder={props.onArmOrder}
          onHold={props.onHold}
          onStop={props.onStop}
          onClearRally={props.onClearRally}
          onSell={props.onSell}
          onRepair={props.onRepair}
          onTogglePause={props.onTogglePause}
          onSetRecipe={props.onSetRecipe}
          onEnqueueForge={props.onEnqueueForge}
          onCancelForge={props.onCancelForge}
        />

        {/* The standing minimap — desktop and tablet, where the bottom-right
            corner can afford a card that never leaves. Compact screens get
            the sheet below instead; the Show also parks the paint loop
            while the card is off. Press-and-drag steers the camera. */}
        <Show when={!isCompact()}>
          <div class="hud-minimap panel">
            <Minimap source={props.minimap} mode={MinimapMode.pan} />
          </div>
        </Show>

        <Show when={isUpright()}>
          <BottomControls />
        </Show>
      </div>

      <Show when={economyPanelOpen() && !docked()}>
        <EconomyPanel />
      </Show>
      <Show when={techPanelOpen()}>
        <TechTreePanel
          onResearch={props.onResearch}
          onCancelResearch={props.onCancelResearch}
        />
      </Show>

      {/* The minimap sheet — small screens only (the ☰-family panel state
          drives it, so Esc and the one-popup rule both apply). A tap on
          the chart glides the camera there and closes it; the scrim is
          the build sheet's: click only, so the map under a departing
          scrim never receives half a tap. */}
      <Show when={isCompact() && minimapOpen()}>
        <div
          class="minimap-scrim"
          aria-hidden="true"
          onClick={() => setMinimapOpen(false)}
        />
        <div class="hud-minimap-sheet panel">
          <Minimap
            source={props.minimap}
            mode={MinimapMode.jump}
            onNavigate={() => setMinimapOpen(false)}
          />
          <button
            class="minimap-close"
            aria-label="Close the map"
            onClick={() => setMinimapOpen(false)}
          >
            ✕
          </button>
        </div>
      </Show>

      <Show when={endCard() === 'gone'}>
        <div class="hud-end">
          <div class="wood-card end-card">
            <h1>The match is gone</h1>
            <p>
              The server no longer knows this match. A room stands for a few
              minutes after its last player leaves and then winds down, and this
              one has. It can't be resumed.
            </p>
            <button onClick={() => goto(location.pathname)}>
              Back to the menu
            </button>
          </div>
        </div>
      </Show>

      <Show when={endCard() === 'eliminated'}>
        <div class="hud-end">
          <div class="wood-card end-card">
            <h1>Defeat</h1>
            <p>Your castle has fallen. The valley fights on without you.</p>
            <button onClick={() => setSpectating(true)}>Watch the rest</button>
            <button class="stone" onClick={() => setQuitConfirm(true)}>
              Quit to menu
            </button>
          </div>
        </div>
      </Show>

      <Show when={endCard() === 'outcome'}>
        <div class="hud-end">
          <div class="wood-card end-card">
            <h1>{won() ? 'Victory' : 'Defeat'}</h1>
            <p>{outcomeLine()}</p>
            <Show when={nextMission()}>
              {next => (
                <button
                  onClick={() => {
                    sessionStorage.removeItem('serf-load-pending');
                    // The same navigation launch() uses: the next
                    // mission's recipe as the whole query string — with
                    // the tier this commission was played at carried
                    // forward, since a campaign taken up on hard should
                    // not quietly drop to normal at the end card.
                    goto(
                      missionUrl(
                        next().id,
                        playersMeta()[myPlayerId()]?.difficulty,
                      ),
                    );
                  }}
                >
                  Continue: {next().title}
                </button>
              )}
            </Show>
            <button
              // Gold is the card's one answer: a won commission's is
              // Continue, so Play again steps back to stone beside it.
              classList={{stone: nextMission() !== undefined}}
              onClick={() => {
                sessionStorage.removeItem('serf-load-pending');
                if (netMode()) {
                  // A bare reload rejoins the finished room by seat token
                  // and lands right back on this screen. Drop the seat and
                  // host a fresh council instead.
                  clearSeatStash();
                  goto(`${location.pathname}?mp=new`);
                } else {
                  // This very URL, from the top — the one navigation that
                  // means "again" rather than "elsewhere".
                  goto(location.search, {force: true});
                }
              }}
            >
              Play again
            </button>
            {/* The decision is made, but the valley plays on behind this
                card — waving it away watches the rest unfold. Solo only:
                a multiplayer loss already has its own spectator path, and
                a won room is winding down. */}
            <Show when={!netMode()}>
              <button class="stone" onClick={() => setObserving(true)}>
                Observe the rest
              </button>
            </Show>
            {/* The recording runs from boot to this moment; saving names
                it by the clock and files it for the menu's Replays shelf.
                Solo, the world lives on behind the card, so a later save
                (from the menu, after observing) simply records more.
                Multiplayer records on the server, which hands each seat
                its copy — but only for a decided match, which this card
                is the proof of. */}
            <button class="stone" onClick={() => props.onSaveReplay()}>
              Save replay
            </button>
            {/* The other thing to do with the recording: watch it, without
                filing it. The match just played is staged in a scratch slot
                and playback opens on it — so the whole game is there to
                watch back from the first tick whether or not the player
                wants the file. Solo only: multiplayer's own recording is
                the server's, handed out for saving, and a room winding
                down is not a screen to walk away from into playback. */}
            <Show when={!netMode()}>
              <button class="stone" onClick={() => props.onWatchReplay()}>
                Watch replay
              </button>
            </Show>
            {/* The way out. No confirmation: the match is decided, so
                there is nothing left to abandon — the only thing this
                card holds that the menu doesn't is the unsaved replay,
                and its button sits right here. */}
            <button class="stone" onClick={() => goto(location.pathname)}>
              Quit to menu
            </button>
          </div>
        </div>
      </Show>

      <Show when={endCard() === 'replayOver'}>
        <div class="hud-end">
          <div class="wood-card end-card">
            <h1>Replay over</h1>
            <p>The recording ends here.</p>
            <button onClick={() => goto(location.search, {force: true})}>
              Watch again
            </button>
            <button class="stone" onClick={() => goto(location.pathname)}>
              Back to the menu
            </button>
          </div>
        </div>
      </Show>

      <Show when={quitConfirm()}>
        <dialog
          class="wood-card confirm-card"
          aria-labelledby="quit-title"
          // A <dialog> in the DOM is merely closed; modality is asked for.
          // Deferred a tick because refs run before Solid puts the element
          // in the document, and showModal() on a detached dialog throws.
          ref={el => queueMicrotask(() => el.isConnected && el.showModal())}
          // Esc lands in controls.ts first (keydown outruns the browser's
          // cancel) and unmounts the card; this catches any close the game
          // did not order, so the signal never says open over a closed
          // dialog.
          onClose={() => setQuitConfirm(false)}
        >
          <h1 id="quit-title">Leave the match?</h1>
          <p>{quitStakes()}</p>
          <div class="confirm-actions">
            <button class="stone" onClick={() => setQuitConfirm(false)}>
              Stay{hasKeyboard() ? ' (Esc)' : ''}
            </button>
            <button
              // showModal() hands focus to the autofocus element, so Enter
              // answers yes — the reflex the native dialog taught.
              autofocus
              onClick={() => goto(location.pathname)}
            >
              Quit to menu
            </button>
          </div>
        </dialog>
      </Show>

      <Show when={adminMode}>
        <AdminPanel onAdmin={props.onAdmin} />
      </Show>

      <TooltipLayer />
    </>
  );
}
