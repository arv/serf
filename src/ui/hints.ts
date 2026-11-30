import type {Enum} from '../shared/enum.ts';
import * as MissionId from '../sim/defs/missionIdEnum.ts';

type MissionId = Enum<typeof MissionId>;

/**
 * Tutorial hint scripts, one per teaching mission. UI-side on purpose: a
 * hint speaks presentation language ("the build card", "the reach ring")
 * and the sim must not know those exist.
 *
 * A step either watches an objective latch (`objective` = its index in the
 * mission def) or is a piece of lore the player acknowledges by hand. Both
 * are stateless against the world: a loaded save fast-forwards past every
 * latched step with nothing persisted, and only the "Got it" acks live (in
 * memory) on the main thread.
 */
export interface HintStep {
  text: string;
  /** Advance when this objective (index into the mission's list) latches;
   * absent = a lore step, advanced by its Got-it button. */
  objective?: number;
}

export const MISSION_HINTS: Partial<Record<MissionId, HintStep[]>> = {
  [MissionId.clearing]: [
    {
      text:
        'Arrow keys or a finger pan. Scroll or pinch to zoom. The big roof ' +
        'is your castle: your stores, your beds, and the building you ' +
        'cannot lose.',
    },
    {
      text:
        'Place a Woodcutter from the build card with trees inside its ' +
        'reach ring. Out of range of every trunk, it is refused.',
      objective: 0,
    },
    {
      text: 'Same rule for the Quarry. Rock inside the ring, or no deal.',
      objective: 1,
    },
    {
      text:
        'There are no roads to draw. The paths your peasants walk wear into ' +
        'trails on their own, and trails are faster.',
    },
    {
      text:
        'Everyone needs a bed. The castle sleeps ten, a house ten more. ' +
        'Raise one before you hire past ten.',
      objective: 2,
    },
    {
      text:
        'Select the castle and hire until eleven live here. Four silver a ' +
        'head, and each recruit walks in. If the purse runs dry, there is ' +
        'silver in the hills north-east.',
      objective: 3,
    },
    {
      text: 'Thirty wood in the castle fulfills the commission.',
      objective: 4,
    },
  ],

  [MissionId.breadAndWater]: [
    {
      text:
        'Rice is a chain: well → paddy field → mill → bento kitchen. Water goes ' +
        'in twice, at the farm and the bento kitchen. Select any workshop to see ' +
        'its buffers.',
    },
    {
      text: 'Raise a Well. Nobody staffs it; whoever needs water draws it.',
      objective: 0,
    },
    {
      text: 'A Paddy Field next, on flat grass near the castle.',
      objective: 1,
    },
    {
      text:
        'Now the Mill. A farm cuts faster than it grinds through the summer; ' +
        'the rest goes to the castle and keeps it grinding all winter.',
      objective: 2,
    },
    {
      text: 'The Bento Kitchen closes the chain. White Rice and water in, rice out.',
      objective: 3,
    },
    {
      text:
        'The speed buttons sit top right. A fishery is the cheaper larder ' +
        'if you need one: any shore, one hut, one hand, nothing going in.',
      objective: 4,
    },
  ],

  [MissionId.ledger]: [
    {
      text:
        'Research happens at the Pagoda, paid in goods your peasants carry ' +
        'there. The study starts when the last load arrives. One at a ' +
        'time. Raise it near the castle.',
      objective: 0,
    },
    {
      text:
        'Mines stand on grass against the mountainside, seam in reach. ' +
        'Dig silver first: research and hiring share one purse.',
      objective: 1,
    },
    {
      text:
        'Open the tech tree and study Ironworking. It opens every iron ' +
        'recipe at the Swordsmith.',
      objective: 2,
    },
    {text: 'Iron next. Another mine, another seam.', objective: 3},
    {
      text:
        'The Swordsmith forges arms and tools from wood and iron. Left alone it ' +
        'makes whatever tool the village lacks; click a recipe to queue an ' +
        'order ahead of that. Yari are one iron, katana two.',
      objective: 4,
    },
    {
      text: 'Four yari in the castle settles the ledger.',
      objective: 5,
    },
  ],

  [MissionId.hammerAndHaft]: [
    {
      text:
        'Every hut here is empty because its tool is gone. No axe, no ' +
        'post. The Swordsmith makes tools and needs none itself. Raise it with ' +
        'the hammer you brought.',
      objective: 0,
    },
    {
      text:
        'A pickaxe costs wood and stone, no iron. Forge that first and put ' +
        'it in the mine.',
      objective: 1,
    },
    {
      text:
        'An axe puts the woodcutter back among the trees. Left to itself the ' +
        'Swordsmith forges whatever post stands open, in the order the village ' +
        'most feels it.',
      objective: 2,
    },
    {
      text:
        'Two tools stand between you and rice: a sickle for the field, a ' +
        'kettle for the oven. The well and the mill staff nobody.',
      objective: 3,
    },
    {
      text:
        'A hammer is lent, not spent: every site borrows one and returns ' +
        'it when the roof goes on, so one hammer means one site at a time. ' +
        'With no site standing, the Swordsmith will not forge more on its own. ' +
        'Select it and queue the other two yourself.',
      objective: 4,
    },
  ],

  [MissionId.levy]: [
    {
      text:
        'The dojo turns rice, a weapon and a villager into a soldier. ' +
        'Raise it now. The raid warning will name what is coming.',
      objective: 0,
    },
    {
      text:
        'Samurai break ashigaru, ashigaru skewer archers, archers feather ' +
        'samurai. Train against what the warning names, and keep six standing.',
      objective: 1,
    },
    {
      text:
        'March everyone at once; the camp guards do not chase far. ' +
        'Right-click the camp and your soldiers will raze it.',
      objective: 2,
    },
  ],

  [MissionId.gildedValley]: [
    {
      text:
        'This one does not end at a camp. Gold pays for the Monument and ' +
        'for Gilded Arms, and a finished Monument wins outright. The seam ' +
        'is at the far end of the valley.',
    },
    {
      text:
        'Deep Mining opens the Gold Mine. Study it at the pagoda. Iron and ' +
        'silver are the price, both in the near hills.',
      objective: 0,
    },
    {
      text:
        'Cut the mine on the knap. Keep rice walking out there or the ' +
        'pick stops, and bring a spare pickaxe. An unstaffed mine looks ' +
        'exactly like a working one.',
      objective: 1,
    },
    {
      text:
        'Now the Monument. It can stand anywhere — the shelf by the seam ' +
        'saves the haul, the town keeps it behind your soldiers. The ' +
        'brigands learn of it the moment the first cartload lands, and a ' +
        'frame stands at a fifth of its finished hit points.',
      objective: 2,
    },
  ],
};
