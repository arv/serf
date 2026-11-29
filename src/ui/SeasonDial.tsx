import {createSignal, onCleanup} from 'solid-js';
import {grass} from '../render/palette';
import {SNOW_COLOR} from '../render/seasons';
import {COMPACT} from './breakpoints';
import {blend, dialTurn, yearRing, yearTip} from './seasonClock';
import {TextTip, tooltip} from './tooltip';

const css = (color: number): string =>
  `#${color.toString(16).padStart(6, '0')}`;

/** The ring, painted once in the valley's own two colors, its grass and the
 * snow that lies on it: it is the same year every match. */
const RING = yearRing(css(grass), css(SNOW_COLOR));

/** How often the dial looks at the year. At the fastest replay gear the
 * sun crawls a degree and a half in this time — a third of a pixel. */
const READ_MS = 250;

/**
 * The dial, in a 40-unit box about (20, 20). The globe and the sun's road
 * are sized so nothing the sun draws touches either of them: the sun's
 * rays reach 4.9 from its middle with their caps, so on a road 12.2 out it
 * spans 7.3 to 17.1 — clear of a globe 7.1 out with its air, and of the
 * rim, which starts at 17.5.
 */
const GLOBE_R = 6.9;
const ROAD_R = 12.2;

/** The sun's eight rays, as one path about its middle. */
const RAYS = Array.from({length: 8}, (_, i) => {
  const a = (i * Math.PI) / 4;
  const at = (r: number): string =>
    `${+(Math.sin(a) * r).toFixed(2)} ${+(-Math.cos(a) * r).toFixed(2)}`;
  return `M${at(3.3)}L${at(4.4)}`;
}).join('');

/** Two lands on a globe of radius 1 — no real coast, just enough to read as
 * a world at a dozen pixels across. */
const LAND =
  'M-.62-.55C-.35-.78.02-.72.12-.5.2-.32.02-.22-.06-.06-.14.1 0 .3-.16.42-.34.55-.55.3-.62.08-.7-.15-.8-.38-.62-.55Z' +
  'M.32-.05C.5-.2.78-.12.85.12.92.36.72.62.48.7.3.76.22.55.28.38.33.22.18.08.32-.05Z';

/**
 * What the dial reads, live — assembled in matchScreen where the scene and
 * the sim's reader both are.
 */
export interface SeasonSource {
  /** The share of its year the scene has reached (Seasons.yearAt): what the
   * sun and the season's name follow, so they agree with the snow on
   * screen. */
  yearAt(): number;
  /** What the season has done to the valley this moment (Seasons.chart):
   * how much snow lies, 0 to 1, and the water's color as sRGB hex. The
   * globe wears both. */
  valley(): {snow: number; water: number};
  /** The sim's tick as of its latest publish (SabReader.tick): what the
   * lakes follow, since the sim alone decides who may walk on them, and
   * the scene's clock may run ahead of it. */
  simTick(): number;
}

/** Per dial, for the ids its gradient and clip go by. */
let dials = 0;

/**
 * The year at a glance: the world in the middle and the sun going round it
 * — high through the summer, low through the winter — inside a rim in
 * summer's green and winter's white that says how far off the next one is.
 * The world is the valley writ small: its land snows over as the valley's
 * grass does, its sea takes the valley's water, and its lit side faces the
 * sun wherever the sun has got to. The tip says what the lakes do next, and
 * when.
 *
 * Polled on its own clock, like the minimap: nothing upstream has to know
 * the dial exists.
 */
export function SeasonDial(props: {source: SeasonSource}) {
  const src = props.source;
  const id = `season-dial-${++dials}`;
  const [at, setAt] = createSignal(src.yearAt());
  const [tick, setTick] = createSignal(src.simTick());
  const [snow, setSnow] = createSignal(src.valley().snow);
  const [water, setWater] = createSignal(src.valley().water);
  const timer = setInterval(() => {
    setAt(src.yearAt());
    setTick(src.simTick());
    const valley = src.valley();
    setSnow(valley.snow);
    setWater(valley.water);
  }, READ_MS);
  onCleanup(() => clearInterval(timer));

  const tip = () => yearTip(at(), tick());
  const winter = () => tip().title === 'Winter';
  /** The sun's bearing from the middle, in degrees clockwise from the top. */
  const bearing = () => dialTurn(at()) * 360;

  return (
    <div
      class="season-dial panel"
      classList={{winter: winter()}}
      role="img"
      aria-label={`${tip().title}. ${tip().body}`}
      {...tooltip(() => <TextTip title={tip().title} body={tip().body} />)}
    >
      <style>{`
        /* A round panel in the chrome row, as tall as the buttons beside
           it. Everything inside is drawn in one 40-unit box: the rim in
           CSS, because only CSS has a conic gradient, and the rest in
           SVG laid exactly over it. */
        #ui .season-dial.panel {
          position: relative; flex: 0 0 auto;
          box-sizing: border-box; width: 38px; height: 38px;
          padding: 0; border-radius: 50%;
        }
        @media ${COMPACT} {
          #ui .season-dial.panel { width: var(--touch-btn); height: var(--touch-btn); }
        }
        /* Radius 19 out, 17.5 in. */
        .season-dial .rim {
          position: absolute; inset: 2.5%; border-radius: 50%;
          -webkit-mask: radial-gradient(closest-side, transparent 92.1%, #000 calc(92.1% + 0.5px));
          mask: radial-gradient(closest-side, transparent 92.1%, #000 calc(92.1% + 0.5px));
        }
        .season-dial svg {
          position: absolute; inset: 0; width: 100%; height: 100%;
          overflow: visible;
        }
        .season-dial .air { fill: none; stroke: #bfe3ff; stroke-opacity: 0.35; stroke-width: 0.4; }
        .season-dial .core { fill: #ffcf4a; }
        .season-dial .rays { fill: none; stroke: #f3b23a; stroke-width: 1; stroke-linecap: round; }
        /* The winter sun is low and pale, as the valley's is. */
        .season-dial.winter .core { fill: #fbeed3; }
        .season-dial.winter .rays { stroke: #d9cdb5; }
      `}</style>
      <div class="rim" style={{background: RING}} />
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <defs>
          <clipPath id={`${id}-globe`}>
            <circle cx="20" cy="20" r={GLOBE_R} />
          </clipPath>
          {/* Day at the top, night at the foot: turned with the sun, so
              the top is always the side that faces it. */}
          <linearGradient id={`${id}-day`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fff6d8" stop-opacity="0.28" />
            <stop offset="0.42" stop-color="#fff6d8" stop-opacity="0" />
            <stop offset="0.62" stop-color="#050a14" stop-opacity="0.45" />
            <stop offset="1" stop-color="#050a14" stop-opacity="0.72" />
          </linearGradient>
        </defs>
        <circle cx="20" cy="20" r={GLOBE_R} fill={css(water())} />
        <g clip-path={`url(#${id}-globe)`}>
          <path
            d={LAND}
            fill={blend(grass, SNOW_COLOR, snow())}
            transform={`translate(20 20) scale(${GLOBE_R})`}
          />
          <circle
            cx="20"
            cy="20"
            r={GLOBE_R}
            fill={`url(#${id}-day)`}
            transform={`rotate(${bearing()} 20 20)`}
          />
        </g>
        <circle class="air" cx="20" cy="20" r={GLOBE_R} />
        <g transform={`rotate(${bearing()} 20 20)`}>
          <g transform={`translate(20 ${20 - ROAD_R})`}>
            <path class="rays" d={RAYS} />
            <circle class="core" r="2.4" />
          </g>
        </g>
      </svg>
    </div>
  );
}
