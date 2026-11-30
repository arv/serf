import {describe, expect, it} from 'vitest';
import {REPLAY_VERSION} from './replayVersion';

/**
 * The guard that keeps REPLAY_VERSION honest. A replay only plays back
 * faithfully if the sim ticks exactly as it did when the log was written,
 * so the version must move whenever that behavior (or the file format)
 * does — and "must" enforced by memory is no enforcement at all. This test
 * hashes every file the compatibility rests on and compares it against the
 * hash pinned below, so any change to the surface fails CI until someone
 * has made the call the failure message asks for.
 *
 * Deliberately strict: the hash is over raw file contents, so a comment or
 * formatting edit fails too. That is the acceptable cost of never missing
 * a real change — the resolution is a ten-second hash update when nothing
 * behavioral moved.
 */

/** The pinned surface. When this test fails:
 *  1. Decide whether the change alters sim behavior or the replay format.
 *     Balance numbers, worldgen, tick systems, command semantics, the
 *     serialized shape — all yes. Comments, formatting, error text — no.
 *  2. If yes: bump REPLAY_VERSION in replayVersion.ts (old replays stop
 *     playing on the new build, which is the honest outcome).
 *  3. Either way: update EXPECTED_HASH to the value the failure prints.
 */
// Still 49 after the Mason: a fifth playbook, an economy rule that stands a
// full garrison's barracks down, and a build-order anchor that counts spoil.
// Playbook data and the rule layer that reads it are brain-side, and
// playback never runs a brain — a replay stores the seats' commands rather
// than re-deriving them (app/replay.ts), so a seat that would decide
// differently today replays as it decided then. The same reasoning the
// "Still 32 after the Warlord's gold line" and "Still 33 after the stance
// engine" entries below record. `nearestSeamGround` is in map.ts and so
// hashes with the sim, but nothing in a tick calls it: the build order does,
// once a beat, and the build order is the brain.
// Still 49 after the worked-out gold seam (TileResource.GoldSpoil): a byte
// in map.resource no earlier build ever wrote, which is format as much as
// behavior — but 49 is this build's own bump and has never shipped, so
// again there is nothing older to break.
// Still 49 after the mission checklist latches before either win is
// declared (systems/victory.ts): 49 is this build's own bump and has
// never shipped, so there is nothing older to break. The change is real
// sim behavior all the same — a commission that asks for a Monument now
// ends with its last line ticked instead of unticked, because the
// monument win used to return before the latch ran.
// 32 for the campaign's ground being composed rather than rolled: every
// tile of every mission map moved, so a mission log re-run on an older
// build is a log played on different ground (see replayVersion.ts).
// Still 32 after the Warlord's gold line and the Abbot's reordered ale:
// both are AI playbook data, and playback never runs a brain — a replay
// stores the seats' commands rather than re-deriving them (app/replay.ts),
// so a seat that would decide differently today replays as it decided then.
// Still 32 again across the glut-forge rule (sim/economyRules.ts), on that
// same reasoning one step further in: not playbook data this time but the
// rule layer that reads it, which is equally outside playback. A seat that
// now halts a forge it used to leave running emits orders whose tick
// semantics are untouched, so yesterday's logs still play back exactly.
// Still 33 after the enums moved to direct imports: every sim file's
// import list changed, and nothing else did — same constants, same
// tables, same order. The hash is over raw bytes, so it moved anyway.
// 33 for the ids themselves becoming numbers: a logged command names its
// kind in a word the screen no longer reads, and a shelf keyed by number
// enumerates in id order rather than in the order it was written. Both
// are in replayVersion.ts at length.
// Still 33 after oxfmt formatted the tree (.oxfmtrc.json): 80-column
// wrapping, no space inside braces, and sorted import lists. Whitespace
// and import order — same constants, same tables, same statements, so
// every tick runs as it did. Side-effect imports are left unsorted by
// config, so nothing's evaluation order moved either. The hash is over
// raw bytes, which is why it moved anyway.
// Still 33 after the stance engine (systems/ai.ts #updateStance, the
// posture table's move into defs/aiPostures.ts, and the playbooks'
// stances field): all of it is brain and playbook data, and playback
// never runs a brain — the log already holds every move the seats made.
// The seats DECIDE differently now; yesterday's logs still play back
// exactly, because the sim that executes their logged commands is
// untouched.
// Still 33 after the war behaviors (warBehaviorIdEnum.ts, AI_WAR,
// harassment sorties, outpost defense, the retreating march, the fleeing
// scout, the grudge): the same reasoning one layer wider. Every verb
// speaks in commands the sim already took; the tick that executes them
// did not move.
// 34 for the herald: a new command kind and a new game event — pure
// format, and format is half of what this version promises (see
// replayVersion.ts).
// Still 34 after the first matchup sweep's two corrections (brain and
// playbook data only): sorties stand down once the impatience ramp is
// walking the bar — the fletcher-abbot standoff was bleeding archers
// into towers past the 120k horizon — and the fletcher's harass clock
// eased from 500 to 900, which returned the deck to a contest.
// Still 34 after oxfmt caught up with the arc's files (CI's
// format:check): whitespace and wrapping only, same statements, same
// tick. The hash is over raw bytes, which is why it moved anyway —
// the same story the "Still 33 after oxfmt" entry above tells.
// 34 also for mixed squads forming up (merged from main): a group move
// deals its spread tiles by arm now (knights front, archers rear) and
// marches at its slowest member's pace, so the same logged order stands
// the same soldiers on different tiles on a different clock (see
// replayVersion.ts). One bump for both halves — they shipped together.
// Still 34 after the pace moved to effective speeds (a booted serf counts
// as the 1.73 he walks, not his raw 1.5): the same behavior the version
// already describes, computed right — and 34 has never shipped a replay.
// Still 34 across the merge that joined the herald arc with the
// formation change: two "34 for" stories above, one version — neither
// half ever recorded a replay without the other, so there is nothing a
// 35 would tell apart (replayVersion.ts tells both stories in full).
// Still 34 after the herald case's comment learned to say where the
// wire screen actually lives (tick.ts, words only): same statements,
// same tick. The hash is over raw bytes, which is why it moved anyway.
// Still 34 after three war-behavior corrections a replayed skirmish
// surfaced (systems/ai.ts, brain only — playback never runs a brain):
// a sortie now reads the defenders' odds at launch instead of one beat
// after, the mid-march homeGuard recall wants a real force at the gates
// rather than any straggler, and a scout lost on a doorstep errand
// doubles that rival's refresh clock. The seats DECIDE differently;
// yesterday's logs hold the commands they decided then, and the tick
// that executes them did not move.
// Still 34 after that arc's review round (brain only again): the burn
// counter caps as it counts instead of at the read, and the stretch
// multiplies by a shifted small factor instead of shifting the clock —
// the same numbers for every reachable value, spelled safely.
// 35 for the sale leaving salvage on the field: the refund and the
// whole shelf are piled where the building stood (a new building type,
// id 20) and carted home by serfs instead of teleporting — retiring the
// two-good rescue set. Death drops ride the same bump: a killed serf's
// cargo and a killed worker's tool fall as salvage where he stood
// instead of dying with him. A logged sale or serf loss re-runs
// differently from that tick on (see replayVersion.ts).
// 36 for the reserve silver seam: every start on every map now has a
// second seam out past its home ring, so a generated world re-rolls
// differently from the same seed and four mission maps' tiles moved
// outright (see replayVersion.ts). The seat that opens it is brain and
// rule work, which playback never runs — the bump is the ground.
// Still 36 after the road techs (systems/ai.ts AI_HAUL): a seat hauling
// from a post out in the country now researches Cobbled Boots and then
// Masonry ahead of its printed line. Brain only — playback never runs a
// brain — so yesterday's logs play back exactly; the hash is over raw
// bytes, which is why it moved anyway.
// Still 36 after oxlint swept the tree (.oxlintrc.json): four sim files
// dropped imports nothing read (hash.ts, world.ts, systems/ai.ts,
// systems/objectives.ts) and one spread lost an empty fallback that
// never added a key. Same constants, same tables, same statements, so
// every tick runs as it did — the hash is over raw bytes, which is why
// it moved anyway.
// 37 for the hire that can be called back: a new command kind (16,
// cancelHire) refunds a queued recruit's silver and, at the head of the
// queue, hands the next man a fresh walk. A new kind is pure format — no
// older log can hold one — and the only new behavior sits behind it, so
// yesterday's logs play back exactly (see replayVersion.ts).
// Still 37 after a unit began carrying his own full health (Unit.maxHp,
// units.ts): armour research already sent a soldier out of the barracks
// above his kind's number, and the field only writes that number down so
// the published health byte can be a fraction of the right thing. He
// musters at exactly the hp he always did, nothing in a tick reads the new
// field, and the save fills it in from the kind for a file that predates
// it — so yesterday's logs play back exactly. The hash is over raw bytes,
// which is why it moved anyway. (Still 37 with the fill-in corrected to
// take what the man is carrying as its floor: armour research is older
// than the field, so an older file already holds soldiers above their
// kind's number. Load-time reading only; no tick moved.)
// 39 for the difficulty setting — and specifically for its campaign half.
// The computer seats playing harder or easier is brain only (a transform
// over composed knobs, plus a slower decision beat on easy), which moves no
// recorded tick; a commission scaling the human seat's larder, hands and
// raid clock by the tier is config the world is BUILT from, and an older
// build drops the field and rebuilds a different opening — as does the
// commission's raid pressure, which moves waves onto different ticks at a
// different size, and a seventeenth command kind (`focusTarget`) that an
// older sanitizeCommand would screen out of a log recorded here. See
// replayVersion.ts. It sits on top of main's own 38 (the seats dealt
// their start spots), which is why this is 39 and not 38.
// (Still 39 after `easy` was retuned — spears only, a
// muster bar it cannot reach, its village at the clamps — and after the
// stance cascade became tierable: all of it is brain-only, and playback
// never runs a brain. Still 39 after the beat stagger was generalized from a
// fixed 5-tick stride to slots across the interval — the same offsets, 0, 5,
// 10, 15, at the printed cadence, so a normal seat's beats did not move; and
// brains do not run in playback anyway.)
// (Still 39 after the stuck-scout fix, resiteExtractor reading its own
// condition, and the build order's gatherer reserve: systems/ai.ts and
// economyRules.ts, which is brain and rule layer — the same reasoning the
// "Still 33 after the glut-forge rule" entry above sets out. A seat now
// stops re-ordering a walk it cannot make, sells a hut standing on bare
// ground, and holds its planks for the woodcutter rather than the well;
// all three speak in commands the sim already took, and playback replays
// the logged commands rather than re-deriving them.)
// 40 for silver's evacuation tier (defs/balance.ts EVAC_PRIORITY, read
// by systems/logistics.ts): the haul board is the sim, and a serf who
// used to shoulder the oldest plank now shoulders the silver instead —
// and for the bed count learning to see a recruit inside the barracks
// (sim/population.ts), which moves the hire gate. In replayVersion.ts
// at length.
// 41 for soldiers taking up room (systems/separation.ts, a new tick
// system between movement and combat): every soldier holds every other
// soldier off, standers hold their ground and walkers go round, an enemy
// rank standing its ground is a wall the men held at it fight, and serfs
// walk through everyone. Positions are the surface — a squad on one enemy
// stands in a ring now instead of a stack, so every strike, chase and
// acquisition in a logged battle lands from different ground (see
// replayVersion.ts). It lands on top of main's 40, the silver tier, which
// is why this is 41: the two shipped in different PRs.
// 42 for the haul tiers becoming shares of the hands (defs/balance.ts
// HAUL_SHARE, read by dispatch in systems/logistics.ts): which serf takes
// which errand is the sim, and lower priority now means less often rather
// than never. In replayVersion.ts at length.
// Still 42 after the seats learned whose ground a seam is (sim/siting.ts
// rivalGround, nearestClaimableResource) and to keep off ground their own
// foundations were just razed on (systems/ai.ts AI_SITING): brain and
// rule work, which playback never runs — a seat that now refuses to dig
// in a rival's yard replays as it dug. economyRules.ts, siting.ts and
// map.ts (an export and a shared scan, no draw moved) are on the surface
// for the sim they are, so the hash moved anyway.
// 43 for the reserve iron seam (map.ts IRON_RESERVE_WORTH): every start
// on every generated map now has a second iron seam out past its home
// ring. Drawn last, so the valley lies as it did — but the ore is there,
// and a replay's mines go looking for it (see replayVersion.ts). The seats
// keeping to their own side of the valley, and off ground their
// foundations were razed on, is brain and rule work playback never runs.
// Still 43 after the wiped march (systems/ai.ts `wipedMarch`,
// Difficulty.remembersWipes): a seat that lost every man of a march
// wants more than that many before it marches on the same castle again.
// Brain and tier-table work, which playback never runs — the logged
// marches re-run as they were marched. Both files are under src/sim, so
// the hash moved anyway.
// Still 43 after the flanking march (systems/ai.ts `flankMarch`,
// Difficulty.flanksTowers): a hard seat plans its own road round the
// towers it knows of and walks it in legs. Brain and tier-table work,
// playback never runs a brain — the legs it logged re-run as legs.
// 44 for holding ground: an eighteenth command kind (`holdGround`) that an
// older sanitizeCommand would screen out of a log recorded here, so the
// squad it stopped keeps marching there — the focusTarget reasoning under
// 39. The stance itself (UnitTaskKind.hold, systems/combat.ts holdGround)
// is a branch no older log can reach. On top of main's 43, the reserve
// iron seam, which is why this is 44 and not 43. In replayVersion.ts at
// length.
// 45 for the Shift-click route: a `queue` flag on the move command and a
// per-unit waypoint list behind it (Unit.orders, tick.ts waypointSystem).
// A new field on the wire is pure format — no older log holds one, and a
// log without one plays back exactly (see replayVersion.ts). On top of
// main's 44, which is why this is 45.
// 46 for the patrol: a `patrol` flag on the move command and on a
// waypoint, which comes round again once taken instead of being spent
// (tick.ts takeLeg). A log that names it plays a single attack-move on
// any build that screens the flag off (see replayVersion.ts).
// Still 46 after the towers learned which way to look (sim/siting.ts
// findSpot `toward`, `nearestRivalStart`; systems/ai.ts `facing`): a seat
// sites a building that fights on the side of its castle the nearest
// stronghold it has found is on. Brain and siting work, which playback
// never runs — a log's towers were placed by command and re-run where
// they were placed. siting.ts is on the surface for the sim it is, so the
// hash moved anyway.
// 47 for seams a player can find (map.ts): a home seam is drawn from a
// center with a clearing around it, and no seam settles for a stub while
// the band still holds a center that can take a whole one. Ore lies on
// different tiles on every generated seed and the rejected centers re-roll
// what is drawn after them, so a replay recorded before this re-runs in a
// different valley (see replayVersion.ts).
// Still 47 after seamFor's comment learned to say that a later pass stops
// at the first center that clears the bar (map.ts, words only): same
// statements, same draws, same valley. The hash is over raw bytes, which
// is why it moved anyway.
// Still 47 after the seam budget's check moved to seamRoom (map.ts): the
// same throw on the same inputs, one function earlier, where the center
// weighing also passes through it. No draw and no tile moved; the hash is
// over raw bytes.
// Still 47 after placeSeam's narrative moved back above placeSeam, where
// extracting seamRoom had left it stranded a function early (map.ts,
// comment placement only). Same statements, same draws, same valleys.
// Still 47 after canPlace grew a reason (world.ts, placementRefusal): the
// rules and their order are untouched — each refusal that returned false
// now returns the name of the rule that fired, and canPlace is that
// function asked whether the name is null. Every site legal yesterday is
// legal today, so a log's placements re-run tile for tile.
// 48 for the miners' ration: a gather recipe may now carry one (defs/
// buildings.ts), the three mines do, production charges it and logistics
// hauls it (systems/), and a mine with an empty pantry stops. That is
// sim behavior in the plainest sense — the same commands on the same
// ground produce a different valley — so the version moves with the hash.
// Still 48 after the four playbooks stopped gating the mill and the bakery
// behind the barracks (defs/aiStrategies.ts): playbook data, and playback
// never runs a brain — a replay stores the seats' commands rather than
// re-deriving them (app/replay.ts), so a seat that would build in a
// different order today replays as it built then. The hash is over raw
// bytes, which is why it moved anyway.
// Still 48 after the opening peace stretched 540s -> 610s (defs/balance.ts
// FIRST_RAID_TICK): the first wave spawns on a different tick, which is
// sim behavior of the plainest kind — but it ships in the same unreleased
// build as the ration that made it necessary, and one build is one
// version. There is no build in the wild that has the ration and the old
// clock, so there is nothing for a 49 to tell apart.
// Still 48 after RATION_STOCK's comment stopped calling the pantry a shelf
// (defs/balance.ts, words only): a shelf is `stock` everywhere else in the
// sim, and the loaves were never there. Same bytes hashed, same behavior.
// Still 48 after the second half of that same correction (systems/
// logistics.ts) and after FIRST_RAID_TICK's note said which side of the
// stretch its 13.4% was measured on. Comments both times.
// Still 48 after rationLeft's doc stopped saying a meal tops the counter
// up to `per` (sim/entities.ts): chargeRation sets `per - 1`, because the
// load that found the pantry empty is the first of the `per` its loaf
// buys. Words; the counter always did this.
// 49 for the Monument: a building type, a placement rule keyed on the gold
// seam, a hold clock in the victory system, and a reveal that puts a
// finished one on every rival's map. The last two are the sharp end — a
// match can now end on a tick and for a reason no earlier build had, and
// the AI's target picture reads the explored grid the reveal writes to, so
// a replay recorded before this diverges in outcome and not just in scenery.
// Still 49 after the Monument's win moved from holding it to finishing it,
// and its reveal from completion to the site's first delivery (systems/
// victory.ts, visibility.ts, defs/balance.ts, entities.ts). Both are sim
// behavior of the plainest kind — a different tick ends the match, and a
// different tick tells rivals where to march — but they ship in the same
// unreleased build as the Monument itself, so there is no build in the wild
// holding the old rule for a 50 to tell apart.
// Still 49 after `holdsGround` (systems/ai.ts, defs/aiStrategies.ts): a seat
// that sets it never marches, which changes what the brain decides — but no
// shipped playbook sets it, so every dealt seat plays exactly as it did.
// 50 for the footprint shove: a building raised over somebody now moves him
// to the nearest walkable tile instead of sealing him inside its walls
// (occupyFootprint, sim/world.ts). Plainly sim behavior — the same command
// on the same tick leaves units standing somewhere else — and unlike the
// Monument's run of 49s there IS a build in the wild holding the old rule,
// since 49 shipped with the Monument. 49 was claimed by that work and by
// this independently, both off 48; this is the one that landed second.
// 52 for passing over a serf who cannot reach the pickup (dispatch,
// systems/logistics.ts). Which serf claims which haul is sim behavior of
// the plainest kind: the same world one tick later has different men
// walking to different buildings, and a replay recorded before it diverges
// immediately.
//
// This number has moved twice under it. The change was cut as 49 off 48,
// went to 50 when the Monument work took 49, to 51 when the footprint shove
// took 50, and to 52 now that paying a site as it rises has taken 51. It has
// been the last one in the queue every time.
//
// 51's note follows.
//
// 51 for a site rising as it is paid for: construction no longer waits for
// the whole bill before the first tick of work, so every building in every
// match tops out on a different tick, hit points climb from the first
// delivery, and the builder is recruited at a different moment — which moves
// the hand that would have carried the next load. This was cut as 50 off the
// same 49 the shove was; the shove landed first, so this took the next
// number rather than sharing one. Two builds in the wild hold older rules
// now, which is exactly what the numbers are for.
// Still 52 after waterFacing was exported for the model lab's pier page
// (sim/world.ts): a keyword, a doc note, and a parameter widened from
// World['map'] to the MapView it only ever reads. Nothing calls it that
// did not before, and it returns the same quarter turn for the same
// footprint. The hash is over raw bytes, which is why it moved anyway.
// Still 52 after AiSeats took an optional playbook per seat (sim/aiSeats.ts):
// the search seam, and the same reasoning as every brain-side entry above —
// playback never runs a brain, so a seat that would DECIDE differently
// replays as it decided then. This one is a step milder still: the argument
// is optional and nothing in the game passes it, so the constructed brain is
// the same object it was on every shipped path. A handed-in playbook is not
// registered in AI_STRATEGIES either, so it cannot ride a save into a
// replay. The hash is over raw bytes, which is why it moved anyway.
// 53 for the kite's price: a ranged unit is planted by his own shot
// (KITE_PLANT_TICKS in systems/combat.ts) instead of firing and re-pathing
// in the same free tick, and the archer is 32 hit points rather than 35.
// Behavior in the plainest sense — every fight resolves on different ticks
// with different men left standing, and the hauls re-planned around those
// fights walk elsewhere. Old logs stop playing, which is the honest
// outcome. It takes 53 rather than sharing the 52 above because that one
// is a shipped number and this changes how a tick resolves; the AiSeats
// seam rode 52 precisely because it does not.
// Still 53 after the plant window was clamped through `plantedUntil`: the
// guard only bites on a cooldown shorter than the plant, and both bows in
// the game cycle at 24 against a plant of 8, so every unit that exists
// resolves to the same tick it did a moment ago. The hash is over raw
// bytes, which is why it moved anyway.
// Still 55 after a Copilot review pass corrected three pieces of prose the
// branch had left describing the world as it was mid-branch — the Archery
// tech's note still said the guard tower was Soldiery's to unlock, the
// tower tooltip still counted the levy's wait in techs, and the README read
// as though soldiers trained at the range. Comments and player-facing text:
// the hash is over raw bytes so it moved, the sim did not.
//
// 55 for the Archery Range, and 55 rather than 54 because main claimed
// 54 while this branch was open (the Monument's bread — its note is
// carried below). Two builds cannot share a number.
//
// The Archery Range: the archer's training option moved off the
// barracks' roster onto a building of its own, so a command an old log
// records — `trainUnit archer` aimed at a barracks — is refused outright by
// this build instead of filling a queue. That is command semantics, not
// playbook data, and it is what earns the bump: the AI half of the same
// change (keepTheQueueWarm reading every hall rather than the first
// barracks, and two playbooks raising a range) is brain-side and would have
// ridden whatever version it merged onto, exactly as the Mason's rule did
// on 49. (Deliberately not spelled as a number: it said "53" until main
// took 54 out from under it, which is the third stale figure this one
// branch has left in this file.)
// Still 55 after the merge with main's build-order credit rule, and after
// the Fletcher's tower step took an `after: soldiery` to replace the brake
// the ungated building no longer applies. Both are brain-side — a playbook
// step and a rule that only reaches the sim as commands — and 55 is this
// build's own bump besides.
//
// Still 55 again after the guard tower lost its tech requirement entirely
// and the Fletcher was rebuilt around the free bow root. The tower is real
// sim behavior — a placement the sim used to refuse it now allows — and
// the playbook half is brain-side as ever (a replay stores a seat's
// commands rather than re-deriving them, app/replay.ts). Both ride 55 for
// the same reason the prereq did: it is this build's own bump.
//
// Still 55 after Archery lost its Soldiery prereq: warfare has two roots
// now and a village can open on the bow without ever unlocking the
// barracks. That is sim behavior in the plainest sense — a research the
// queue would have refused is accepted, and every clock behind it moves —
// but 55 is this build's own bump and has never shipped, so there is
// nothing older to break. The same reasoning the "Still 49" entries below
// record.
// 54 for the Monument's bread, halved from twenty loaves to ten: a
// building's cost is consumed as its site rises, so every tick after the
// first delivery carries different stores. The placement change that
// shipped beside it did NOT need the number — nothing in the sim asks a
// placement to be paid for, so what moved was when two policies send a
// command a logged replay already contains.
// Still 54 after the Mason took up the sword line (weaponMix [0] →
// [1, 0], knights ahead of spearmen): playbook data, and playback never
// runs a brain — a replay stores the seats' commands rather than
// re-deriving them, so a seat that would decide differently today replays
// as it decided then. The same reading the Warlord's gold line and the
// Abbot's reordered ale got. The hash is over raw bytes, which is why it
// moved anyway.
// Still 54 after the lone anvil started forging the counter
// (economyRules.ts `forgeTheCounter`, now firing for smith 0 when it is
// the seat's only forge): the same reading again, one layer in. The rule
// runs inside a brain and its output is a seat's commands — and playback
// builds no seats at all (app/simWorker.ts: `ai = replay ? null : new
// AiSeats(world)`), so a forge that would be re-tuned today re-tunes in a
// logged replay exactly where the recording says it did. The hash is over
// raw bytes, which is why it moved anyway.
// Still 54 after playbooks gained `skipsRules`: the field is read once in
// the AiBrain constructor to seed which economy rules that seat runs, and
// playback constructs no brains (app/simWorker.ts). No shipped playbook
// names one yet, so the sim is bit-identical today either way — the hash
// is over raw bytes, which is why it moved.
// Still 54 after the lone anvil's counter moved from the standing forge
// count to the plan's (economyRules.ts `plannedSmiths`): a rule inside a
// brain again, and playback builds no brains.
// Still 54 after main's build order learned to borrow (AI_CREDIT in
// systems/ai.ts, from the other branch): a seat may lay a foundation whose
// bill the shelf is a load short of, which changes what the seats DECIDE
// and nothing about how a tick executes what they decided. That note
// arrived here saying "still 53" because it was written against a main
// that had not seen the Monument's bread yet — the bread is a consumed
// cost and did move the number, so the two meet at 54 rather than at
// either one alone.
// 56 for a gatherer answering only for ground it can walk to: canPlace
// refuses a hut whose only resource is walled in (map.ts
// canWorkResourceNear), so a placeSite command that used to be accepted is
// now refusable and every AI valley lays its foundations somewhere else.
// The gather loop asks the same question, but only as a guard on its own
// search — a hut that can reach anything picks its trip in the ring order
// it always did — so the sim's day-to-day is untouched and the only
// outcome that moves is the hut whose ground lies past a detour longer
// than its whole radius. Behavior either way, so old logs stop playing.
// Cut as 54, landing as 56: main took 54 for the Monument's bread and 55
// for the Archery Range while the branch was open.
// The rest of the arc is outside the surface: the card's two numbers and
// its tooltip (protocol/, ui/), the reach outline (render/), and the
// re-siting rule's condition, which is brain-side the way every other
// economy rule is — playback never runs a brain.
// 57 for the fishery's footprint, 3x3 down to 2x2 (defs/buildings.ts):
// canPlace measures the ground and the water against it, placeBuilding
// blocks the tiles it covers, and both answer differently now — shores
// that could not take a fishery can (416 legal sites on seed 1 against
// 379), and the four tiles a standing one blocks are not the nine it
// blocked. Sim in the plainest sense; see replayVersion.ts. Cut as 55,
// landing as 57: main took 55 for the Archery Range and 56 for the
// reachable-ground rule while the branch was open. (The hut it carries got
// smaller in the same commit, and that half is render only.)
// 59 for the armory holding one of each arm (START_STOCK in
// sim/defs/balance.ts): two spears and a sword became a spear, a sword and
// a bow, so every seat's opening army is one soldier smaller and the hauls
// planned around the missing spear walk elsewhere. A balance number in the
// plainest sense, the same kind the Monument's bread was.
//
// Cut as 56, landing as 59: main took 56 for the reachable-ground rule, 57
// for the fishery's footprint and 58 for the load home while the branch
// was open. Four numbers for one change, and the notes above carry the
// same line about themselves — which is the pattern worth reading rather
// than any one of the four.
//
// The playbook half rode it for free, as playbook data always does: the
// Warlord's ironworking moved second (the rack no longer carries it to a
// raiding party) and the Fletcher's notes stopped describing two spears.
// 60 for the Archery Range taking the barracks' footprint (2x2 -> 3x3, in
// defs/buildings.ts). What started it is the model — KayKit authors the
// range larger than the barracks and the renderer scales off min(w,h), so
// at two it read as a shed — but a footprint is not costume, on exactly the
// reasoning the fishery's note above gives one paragraph earlier: nine
// tiles of flat ground instead of four makes a placeSite an old log could
// have carried refusable, nine blocked tiles re-route every hauler that
// walks past it, and sight measured from the footprint edge reveals a wider
// ring. Behavior, so old logs stop playing. Cut as 57, landing as 60: main
// took 57 for the fishery, 58 for the load home and 59 for the armory while
// the branch was open.
// Still 60 for the range's stone going 2 -> 6 alongside it: a build cost is
// behavior of the plainest kind — four more hauls before the site rises,
// and a dearer repair with it (REPAIR_COST_SHARE) — but 59 is this build's
// own bump and has never shipped, so there is nothing older to break. The
// same reasoning the "Still 49" entries above record. It rides here because
// it is the same decision: nine tiles bought for one token course of
// masonry was the cheapest large footprint in the game. The Fletcher is the
// seat that pays for it — the one playbook built on the bow, digging no
// iron and quarrying once — and its campaign still lands
// (aiStrategies.test.ts); its quarry is second in its plan, ahead of
// everything but the axe, and the range is well down the order behind it.
// Still 60 for the range's hit points going 150 -> 200 with them, on that
// same never-shipped reasoning, and it is the same decision a third time: a
// building on the barracks' footprint at nearly the barracks' price does
// not also get to be a shed to knock over. Real behavior — a raid that used
// to level a range leaves it standing, and every tick of that fight lands
// somewhere else.
// Still 60 after sellForTheWoodcutter (economyRules.ts, and its id): a rule
// inside a brain, which is the one kind of change this file has never had to
// bump for — playback replays the commands a seat issued, not the reasoning
// that issued them (app/replay.ts), so a seat that would now tear down its
// barracks to buy an axe replays as whatever it actually did that day. The
// same reasoning the "Still 49 after the Mason" and "Still 54 after the lone
// anvil's counter" entries above record. The hash is over raw bytes, which is
// why it moved anyway.
// Still 60 after research stopped spending goods it had already promised
// to a haul (tick.ts, releaseShelfPromises). Real sim behavior — the hauls
// die at the moment the shelf is spent instead of when the carrier arrives
// to find nothing — but 60 is this build's own bump and has never shipped.
// The bug it fixes is older than this branch and nothing to do with it: a
// tech is bought straight off the shelf against `stock` alone, so four iron
// reserved for a smith bought Ironworking anyway and left reservedOut over
// a stock of nothing (checkInvariants caught it in ai.test.ts once the
// range's footprint re-timed seed 11 into the collision).
// Still 60 after a review pass untangled a run-on in sellForTheWoodcutter's
// doc comment — and corrected the example inside it, which offered a well as
// the cheap roof to sell when the well is one of the three the rule refuses
// to touch. Comment only; the hash is over raw bytes, which is why it moved.
// Still 60 after sellForTheWoodcutter learned that a sale returns what the
// building is HOLDING as well as half its price (Copilot's read of
// tick.ts's sellBuilding, and correct): a weaponsmith on bowstaves sits on
// three planks that the rule was not counting, so it could reach past the
// smallest sale that would actually have covered the shortfall. Rule
// behavior, which is brain-side — but it changes which building a seat
// tears down, so it is named here rather than left to the hash.
// 61 for the repair pull (systems/logistics.ts): which hand takes which
// haul, and in what order, is sim behavior of the plainest kind — every
// good in the village is somewhere else a second later. The note in
// replayVersion.ts says what it fixes and why it pulls rather than books.
// Cut as 55, landing as 61: main took 55, 56, 57, 58, 59 and then 60 for
// the Archery Range's footprint while the branch was open — six numbers
// for one change, and the same drift every note above records of itself.
// Still 61 after the note in takeStandingJobs saying why the load-home
// route sorts on job.priority and not the effective tier: a comment, and
// the hash is over raw bytes.
// Still 61 after PULL_STRIDE was derived from the goods rather than
// written as 64: the stride only ever keys a scratch map built and spent
// inside one dispatch pass, and both numbers clear every good id, so the
// pairs group exactly as they did. The hash is over raw bytes, which is
// why it moved anyway.
// 62 for a study being carried to the Abbey before it begins (tick.ts,
// systems/logistics.ts, systems/research.ts): the research command bills
// the Abbey instead of spending off the storehouse, the goods are hauled
// in load by load, the clock starts when the last one lands, and every
// tech's duration was cut to 0.6 to pay for the walk. Sim behavior in
// every direction — goods leave the shelf on different ticks or not at
// all, hauls that never existed take hands off the board for a minute at
// a time, and every unlock lands somewhere else. The order is taken on
// credit too, so a log can carry a research an older build threw away.
// Cut as 60, landing as 62: main took 60 for the Archery Range's
// footprint and 61 for the repair pull while the branch was open.
// Still 62 after the shelf-promise release moved from research to hiring
// (tick.ts): research does not spend off a shelf any more, so the guard
// main wrote for it had no caller — and the hire, which does spend that
// way, is the sharper case now that a study's bill pulls silver OUT of the
// storehouse. Real behavior, and 62 is this build's own bump and has
// never shipped, so there is nothing older to break. The same reasoning
// the "Still 60" entries above record.
// Still 62 after a settled line of a study's bill gives up its FIFO age
// (Copilot's read of the demand loop, and correct): the clock is per
// (building, good) and an Abbey wants ale for a bill and for its
// festivals, so a settled ale line handed the next barrel the age of the
// study. Real sim behavior — it decides which tier-2 haul is served first
// — but 62 is this build's own bump and has never shipped, so there is
// nothing older to break. The same reasoning the "Still 60" entries above
// record.
// Still 62 after the last load opens the books on the tick it lands
// (Copilot's read of the system order, and correct): researchSystem runs
// before logisticsSystem, so a bill settled at the Abbey's door was a
// bill the research pass had already looked at, and `started` flipped a
// tick late — a snapshot with nothing left to carry and the study still
// reading as delivered. Settling the bill starts it now, in one place.
// The study's own clock is unmoved either way; what moves is which tick
// the flag turns over on, which is real sim state. 62 is this build's own
// bump and has never shipped.
// Still 62 after the masons were given the door ahead of the scholars
// (Copilot's read of deliver(), and correct): an Abbey can owe an ordered
// repair and a study in the same stone, the board ranks the repair first
// and main's repair pull drags walking loads up to that tier — and the
// study was taking the stone at the door anyway, undoing all of it. Real
// sim behavior, and 62 is this build's own bump and has never shipped.
// The snapshot half of the same review is protocol rather than sim: an
// unreadable bill is now absent rather than empty, so a study whose Abbey
// fell this tick cannot draw as fully delivered.
// Still 62 after the study bill was added to clone and hash. clone.ts's
// own note says it plainly — "when World or its records grow, update THIS,
// save.ts, and hash.ts together" — and Building grew a researchNeeds this
// branch never carried through: the clone shared it by reference (the
// spread copies the pointer, and every other GoodAmounts on the record is
// copied explicitly for exactly that reason), so a snapshot watched the
// original's loads land as its own. hashWorld now mixes it beside the
// repair bill it is the twin of. save.ts needs nothing — it serializes
// buildings whole. Neither is replayed state, and 62 is this build's own
// bump besides.
// Still 62 after hashWorld learned to read the whole of a player (#259).
// It mixed two things per seat — `alive` and a count of researched techs —
// so which techs, the study in hand (its tech, ticksLeft, abbey, started),
// the festival buff, pavingUnlocked, and the seat's kind, playbook and tier
// were all invisible to it, and a clone or save that dropped any of them
// round-tripped to an identical digest: the clone/save/hash triangle test
// structurally could not see a player. The digest changes no sim behavior
// and is not replayed state — its only non-test callers are the perf
// tools (tools/perf/digest.ts, stress.ts) — so this is the same "Still"
// as the study-bill entry above it.
// Still 62 after the replay learned to carry what the table said
// (app/replay.ts): an optional `chat` list beside the commands, never
// among them. Compatible both ways — a file without it plays as it always
// did, and a file with it plays on an older build minus the words, since
// parseReplay ignores what it does not know — and chat never reaches the
// sim, so no tick moved. Format in the file, nothing in the world; and 62
// is this build's own bump and has never shipped besides. Still 62 again
// after the parser began holding a line's seat to the table the config
// lays: a screen on read, the shape of the file untouched.
// 63: the festival reaches the field (systems/combat.ts strikeCooldown, and
// the fightSpeed key in techHelpers.ts), and the brewery is priced in stone
// (defs/buildings.ts). Both are sim behavior — a strike lands on a different
// tick, a site asks for different loads — and the note in replayVersion.ts
// says which logs diverge and where.
// Still 63 after the brewery went to twelve stone (defs/buildings.ts): 63
// is this build's own bump and has never shipped, so there is nothing older
// to break, and the note above already names the price among its reasons.
// Still 63 after the research walker learned to skip a study nobody can
// supply (systems/ai.ts): brain, not sim — playback never runs a brain,
// and the log already holds every order the seat gave.
// Still 63 after the Abbot finished the ale line and the Warlord's long-war
// tail took it (defs/aiStrategies.ts): playbook data, and playback never
// runs a brain — the log holds every order the seats gave.
// Still 63 after Ale Rations' description named the range's cask beside the
// barracks' (defs/techs.ts): prose in a def, and the cask was always both.
// Still 63 after a batch's length became a named function in its own file
// (batchTicks.ts) and the batch started remembering it
// (Building.prodTicksTotal): the same modifiers over the same recipe,
// rounded the same way, stamped where the card's forge bar can read it.
// The stamp is written by the tick and read by nothing in it — a logged
// command re-runs through the same arithmetic it always did — and a save
// that predates the field loads as it always did, the field simply
// absent (the banditsEnabled precedent in save.ts: an optional field is
// no format break).
// 64 for a study that can be called off: a nineteenth command kind
// (cancelResearch), which is format — a log recorded on this build can
// carry an order an older sanitizeCommand throws away, and a seat that
// never dropped its unpayable study never takes up the next one. The
// full story is in replayVersion.ts.
// Still 64 across the review rounds on that command: abandonResearch moved
// to systems/research.ts and calls its own hauls back the way cancelRepair
// does, and the question "is anybody else keeping this good's clock?" —
// a repair's bill, a study's, the Abbey's standing festival ale — became
// one predicate in world.ts (stillWants) that the matcher's clearDemandAge
// asks along with the study's two endings — and the study's hauls are now
// called off in one place (dropStudyHauls), before those clocks are read
// and on the debug lever's path as well as the player's, and a delivered
// load gives up its reservation before it goes through the door rather
// than after (systems/logistics.ts), since the threshold is where that
// question is now asked, and a settled repair asks the same predicate
// before dropping a clock a study is still keeping — and a halted roof
// keeps its age, a study called off sweeps its hauls by id so a fallen
// Abbey's loads still come home in the carrier's hands, and a rehomed load
// is marked for the bill it is actually walking into. 64 is this build's
// own bump and
// has never shipped, so there is nothing older to break; the tick really
// does move, which is why the hash is re-pinned rather than argued away.
// 65 for ages that lapse with the last demand keeping them: the matcher
// marks which demands hold each FIFO clock and settles the clocks itself
// every pass (settleAges, systems/logistics.ts), a finished bill only takes
// its own mark off, and stillWants is gone. Which errand a serf answers
// first moves with it; the full story is in replayVersion.ts.
// Still 65 across #276's first review round: hashWorld now mixes those
// clocks and their marks, and a training order leaving the queue takes its
// mark off the goods no other order still wants (releaseSpentTrainingHolds)
// — the same gap between passes a finished bill already closed. 65 is this
// build's own bump and has never shipped, so there is nothing older to
// break.
// 66 for the stop order: a twentieth command kind (sim/commandKindEnum.ts,
// applied in sim/tick.ts), which an older build's sanitizeCommand throws
// out of a log recorded here — the squad marches on there, and the battle
// that follows is fought from different ground. In replayVersion.ts at
// length.
// Still 66 after the stop learned to reach a chaser: a focused or
// acquired target is spelled as a target with the task left idle, so the
// order now reads a man's feet and his target rather than his task alone.
// Real tick behavior — a stopped man drops a chase he used to keep — but
// 66 is this build's own bump and has never shipped, so there is nothing
// older to break.
// 67 for the clearing's silver seam and the larder that works it: six
// tiles of ore where bare grass was (defs/maps/clearing.json) and a
// changed opening stock for mission 1 (defs/missions.ts). Ground and
// first-tick stock are both worlds a log re-runs in, so a mission log
// recorded before this build plays back in a different valley. See
// replayVersion.ts for why the ground moved — the commission was
// unwinnable on `hard` without it.
// 68 for the forge's bare-larder rule (autoForgeIndex, systems/production.ts):
// a Smith on auto now forges the scythe, the cauldron or the rod ahead of
// the widest gap when there is no bread on any shelf. Real tick behavior —
// which batch a Smith starts is decided inside the tick, and one different
// batch moves every haul and bind after it, so yesterday's logs cannot
// re-run. replayVersion.ts carries the whole argument.
// 69 for the doorstep and the load that waits on it (systems/logistics.ts):
// a serf keeps the spot where he set a load down for DELIVERY_STAND ticks
// instead of being strolled off it by wander on the tick he delivers, and
// a load is left on the board for a man already walking to its source
// rather than dealt to whoever is idle across the valley. Real tick
// behavior twice over — different hands take different loads, and the
// random stream moves with them, since both halves change which serfs are
// idle for wanderSystem to draw for.
// 70 for the same withholding reaching the whole of a man's errand rather
// than its last leg: one still walking to the shelf to COLLECT a load is
// as surely bound for its destination as one already carrying it. Same two
// axes as 69, and the same reason the stream moves — a withheld load is a
// man left idle.
// Still 70 after the digest learned a waiting task's clock (hash.ts) and
// two logistics comments were corrected: hashWorld is a TEST tool — no
// tick calls it (only the suite and tools/perf), so nothing a replay
// re-runs moved. It hashes more of the world now, not differently: an idle
// serf's `until` gates when wander next draws for him and a gatherer's
// gates when his swing lands, so two worlds apart only in one of those
// used to digest as identical and diverge on the following tick. The same
// reasoning the "Still 33 after the enums moved" entries keep — the hash
// is over raw bytes, so it moved anyway.
// 71 for the two arms' clocks: the archer's course at the range, the
// knight's at the barracks, and the bowstave, the spear and the sword at
// the Smith. Five durations in defs/buildings.ts and nothing else — no
// stat, no cost, no rule — but a course and a forge that finish on
// different ticks re-time every haul, hire and march behind them, which is
// behavior in the first minute of any log.
// Still 71 after the spearman's course went back to its printed ten: it
// was the sixth of those durations for one commit, and 71 is that same
// commit's own bump, never released, so there is no older log stamped
// with it to break. The hash is over raw bytes and moved regardless.
// Still 71 again after two comments in defs/buildings.ts were corrected
// to that revert (one still called the archer's course nine seconds, one
// still handed the range's second to both steel arms rather than the
// knight alone). Prose only — no constant, table or statement moved — and
// the hash is over raw bytes, which is the whole reason it moved.
// 72 for the civilians' knives: a serf answers the man cutting him down,
// fights like a weak melee unit while an A order is on him, and — the part
// that moves positions rather than hit points — takes up room in the
// separation pass for as long as that order stands (defs/units.ts MILITIA,
// units.ts fightOf and takesUpRoom).
// Still 72 after the AI's last stand (warBehaviorIdEnum `lastStand`,
// systems/ai.ts #lastStand): a seat with no soldier standing, no roof that
// could train one and an enemy at its storehouse sends the village in with
// its knives. All brain, and playback never runs a brain — a replay stores
// the seats' commands rather than re-deriving them (app/replay.ts), so a
// seat that would send its serfs today replays as it decided then. The
// same reasoning every "Still 32/33 after..." entry above records. The
// hash is over raw bytes, which is why it moved anyway.
// Still 72 after the review's coverage round: `releaseFromWork` was moved
// back above orderMove's own JSDoc (it had been inserted between that
// contract and the function it documents, quietly re-attaching it to the
// helper), that contract now mentions the A order that can hand a villager
// an assault, and tests were added for the gestures and the wire — none of
// which is a statement the sim executes. Prose and tests; the hash is over
// raw bytes.
// Still 72 after a second review round closed three more of this same
// unreleased bump's edges: the last stand now reads an ARMED enemy rather
// than an enemy soldier (the rival's serfs carry the same knife this build
// hands out, and a mob of them at the storehouse is exactly the case the
// stand is for), a plain click on a hostile building stands a raiding
// villager down instead of leaving him armed, and a man who leaves the
// separation roster leaves his consecutive-hold count behind — that roster
// changes from tick to tick now, and the count is only kept honest for the
// men inside it. Sim behavior, all three, and all of it 72's own.
// Still 72 after one comment in tick.ts was corrected to what the code
// does: a right-click on an enemy building has never walked a serf
// anywhere — the assault branch skips him and returns before any walk is
// planned — and the comment beside it claimed a plain walk. Prose only,
// and the hash is over raw bytes.
// Still 72 after the review round on #294 tightened three of its own
// edges: a focus order no longer sticks to a civilian who is not under an
// attack order (tick.ts, units.ts fightOf), an assault on a building
// releases a villager's job and post the way the walk beside it does, and
// the last stand counts the soldiers on a wall as soldiers. All three are
// this same unreleased bump's own behavior — there is no older log stamped
// 72 to break — and the hash is over raw bytes, which is why it moved.
// 73 for the knife's price: MILITIA.damage one point to two (defs/units.ts),
// which is the only statement that moves. 72 set it below the bottom of the
// scale rather than at it — nine serfs under an A order to put down one
// knight, and eight dead to leave him standing — so the charge now costs
// seven with three walking away. MILITIA_BUILDING_MULT reads the same
// figure, so the mob's siege doubles with it (a camp in a quarter of an
// hour, not half of one). 72 is on main, so there are logs stamped with it
// that a two-point knife would replay wrong: a blow that kills a tick
// earlier moves every draw behind it.
// Still 73 after the review round on #295 tightened the bump's own tests
// and prose: the seven-versus-knight tally now pins the three survivors
// rather than "fewer than seven", the camp test asserts the twenty points
// a half-minute of chewing takes off (ten at the old price, so it is what
// tells the two apart), and three comments that gave one threshold for
// every foe now give the bandit's and the knight's. Tests and prose — no
// statement the sim executes moves — and the hash is over raw bytes.
// Still 74 after the review round on this same bump closed the gap it
// opened: `#marchParty` told the retreat and the wipe lesson who marched,
// but the flanking legs (systems/ai.ts #followMarch) still ordered the
// whole roster, so recruits the barracks finished mid-walk were swept out
// with the column and then left walking at the garrison when the column
// turned home. The legs order the column now. 74 is unreleased, so there
// is no log stamped with it to break — and the hash is over raw bytes.
// Still 74 with the builder's swing: the question "is there bought work at
// this frame" moved out of systems/staffing.ts into `builderHasWork`
// (systems/construction.ts) so the snapshot can ask it too. The staffing
// call site is the same three tests it already ran — the halt it gained is
// one the recruiting sweep skips on the line above — and construction only
// gained an export, so no tick executes a different statement. What
// changed is who the renderer is told is working, which is not the sim.
// 75 for the valley's puddles becoming lakes: sim/map.ts settles every
// body of water short of a 7x7 one, closes a cut-off pocket with the
// terrain that cut it off, and digs the water-access pond to the same
// size. Every tile of every generated map moves, so a skirmish log
// re-run here is a log played on different ground — which is what the
// builder's swing above, landing beside it, did NOT do.
// Still 75 after the player-facing copy pass: four files in the surface
// carry player-facing strings — a playbook's blurb (defs/aiStrategies.ts),
// a difficulty's blurb (defs/difficulty.ts), a commission's briefing and
// tagline (defs/missions.ts) and a tech's desc (defs/techs.ts) — and the
// pass rewrote those strings and nothing else. No number, no effect, no
// table and no ordering moved, and nothing in a tick reads any of them, so
// every log plays back exactly as it did. The hash is over raw bytes,
// which is why it moved anyway. The review round moved it a second time,
// rewriting Ironworking's desc to name the recipes it actually gates —
// same file, same kind of string, same nothing behind it.
// Still 75 for the playback horizon: app/replay.ts refuses a document
// whose endTick claims more than a day of sim time. Nothing a tick does
// moved, and every log the game has ever written parses exactly as it did
// — a real match ends in minutes, and the ceiling is an upper bound on a
// field rather than a change to what the field means. A version bump
// would be the wrong answer even for the crafted file it does refuse,
// since bumping stops EVERY old replay rather than that one.
// 76 for the Monument losing its ground rule: a spot the placement pass
// used to refuse now takes the building, so a command an old log had
// dropped is executed, and the tailings a worked-out gold seam left behind
// are gone with the one rule that read them (replayVersion.ts at length).
// Still 77 for the monument saying so: the first load into a monument site
// raises an event (systems/logistics.ts) and a match a monument decides
// records where it stood (MatchOutcome.monument, systems/victory.ts). Both
// are things the sim tells the client and nothing a tick reads back —
// events are drained by the host and the outcome is only ever tested for
// its state — so every logged command lands on the same world it did.
// 78 for half again every unit's hit points: every fight between men
// resolves on different ticks with different men left standing.
// 79 for winter on the ground: the snow slows every walk and a serf hauls
// four to a sled.
// 80 for wheelbarrows: summer hauls go two to a barrow (replayVersion.ts).
// Still 80 when hashWorld learned to read the good a man is carrying (it
// mixed how many and on what cart, never what): a test tool's digest, no
// tick moves. Still 80, unreleased, when a man at the castle took his cart
// on the spot and a cart walking home learned to wait out the doorstep and
// a blocked walk, and a cart at a well stopped folding in buckets it never
// stood at the windlass for: these ride with 80's carts.
// 81 for water haulers walking to the well's crank side: every water haul
// can end on a different tile, a few ticks later (replayVersion.ts).
// 82 for the field's year: the wheat farm cuts only in the harvest, at a
// pace that keeps the year's total, and its farmer leaves for the winter.
// 83 for the scythe wintering in the castle rather than on the farm's
// rack, and the field asking for it back only with the thaw.
// 84 for dearer carts: a sled takes three wood at the Smith, a barrow two.
// Still 84 after the march learned to clear the yard (systems/ai.ts
// `clearYard`, Difficulty.clearsYard): a hard seat attack-moves to a
// castle's doorstep and turns on the storehouse only once anybody holding
// the yard is gone. Brain and tier-table work, which playback never runs —
// the logged orders re-run as they were given. Both files are under
// src/sim, so the hash moved anyway.
// Still 84 after `withdrawWounded` was retired (systems/ai.ts,
// warBehaviorIdEnum 8): a hard seat no longer steps its wounded out of the
// line. Brain work again, which playback never runs. Still 84 for the
// measurements written into defs/difficulty.ts beside it: words only.
// 85 for a halted post's rack: the tool waiting on an unmanned post goes to
// the shelf and home when the post is halted (replayVersion.ts).
// 86 for a halted site's rack: the post tool a site pre-ordered goes the
// same way, and a site's shelf is read by evacuation, supply and the
// Smith's census.
// 87 for a halted site's hammer: it goes back on the shelf and the bill,
// and a halted site takes no re-homed load.
// Still 87 for the feudal Japan retheme: the names, descriptions and
// mission text in sim/defs were reworded, and nothing else. No number, id
// or table moved, and nothing in a tick reads any of those strings.
const EXPECTED_VERSION = 87;
const EXPECTED_HASH = '1a9398bd9136b309c03a879bd0f7d1ef';

/**
 * Everything a replay's playback depends on, as raw source:
 * - the sim — the machine the log re-runs through: systems, defs,
 *   worldgen, pathfinding, command application;
 * - the authored mission maps (defs/maps/*.json) — a mission replay's
 *   world is built from the file, so a tile tweak reshapes the playback
 *   the same way a worldgen change does;
 * - the shared primitives it computes with — a new Rng constant or grid
 *   rule reshapes every tick downstream;
 * - the replay format itself: shape, screening, serialization.
 */
const SOURCES = import.meta.glob(
  [
    '/src/sim/**/*.ts',
    '/src/sim/defs/maps/*.json',
    '/src/shared/*.ts',
    '/src/app/replay.ts',
  ],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);

/** Repo-relative and sorted, so the hash is stable across machines. */
function surface(): [string, string][] {
  return Object.entries(SOURCES)
    .map(
      ([path, raw]) =>
        [path.replace(/^\/src\//, ''), raw as string] as [string, string],
    )
    .filter(([path]) => !path.endsWith('.test.ts'))
    .filter(([path]) => path !== 'sim/testUtils.ts') // test scaffolding, never ticks
    .filter(([path]) => !path.startsWith('sim/debug/')) // DEV-only observers of the world
    .filter(([path]) => path !== 'shared/replayVersion.ts') // the version is the output, not the surface
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

async function surfaceHash(): Promise<string> {
  let joined = '';
  for (const [path, raw] of surface()) {
    // Normalized newlines: the hash must say "the code changed", never
    // "this checkout's line endings differ".
    joined += path + '\0' + raw.replaceAll('\r\n', '\n') + '\0';
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(joined),
  );
  return [...new Uint8Array(digest)]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

describe('replay version', () => {
  it('is bumped when the compatibility surface changes', async () => {
    const actual = {version: REPLAY_VERSION, surfaceHash: await surfaceHash()};
    expect(
      actual,
      'The replay compatibility surface changed. If sim behavior or the replay format ' +
        'moved, bump REPLAY_VERSION in src/shared/replayVersion.ts; either way, pin the ' +
        `new hash in this test. Current surface hash: ${actual.surfaceHash}`,
    ).toEqual({version: EXPECTED_VERSION, surfaceHash: EXPECTED_HASH});
  });

  it('covers the files that exist (a moved surface must not silently vanish)', () => {
    const files = surface().map(([path]) => path);
    // Spot anchors, not a full listing: if these are present the glob is
    // rooted right, and the hash covers whatever sits beside them.
    expect(files).toContain('sim/tick.ts');
    expect(files).toContain('sim/defs/balance.ts');
    expect(files).toContain('shared/rng.ts');
    expect(files).toContain('app/replay.ts');
    expect(files.length).toBeGreaterThan(30);
  });
});
