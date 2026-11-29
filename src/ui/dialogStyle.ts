import {COMPACT} from './breakpoints';
import {
  CHUNKY_GOLD,
  CHUNKY_SMALL,
  CHUNKY_STONE,
  COMIC_LETTERING,
  WOOD_TOKENS,
  chunkyButton,
} from './woodStyle';

/**
 * Every dialog's look: the match's cards (briefing, the end cards, the quit
 * question) and the map editor's. A string to interpolate into a host's
 * style sheet, because the editor mounts into #ui without the Hud.
 *
 * The surface is the HUD's own dark glass, warmed: a card stands over the
 * match, so it is made of what the match screen is made of. A light wood
 * plank there was the start screen's material dropped onto the HUD and
 * matched nothing around it. The voice is the signpost's (woodStyle.ts):
 * outlined Lilita for the title, Nunito for the copy, and its chunky
 * buttons a size down. That is what says this is the same game as the
 * menu it was launched from.
 *
 * Markup:
 *
 *   .dlg-scrim          the dim and blur behind a card. A modal <dialog>
 *                       uses its ::backdrop instead and wears .dlg itself.
 *     .dlg[.win|.loss]  the card; the tone tints its crown
 *       .dlg-eyebrow    optional small line over the title
 *       h1, p
 *       .dlg-actions    chunky buttons: stone, with one .primary in gold —
 *                       the answer the card is asking for. .block puts a
 *                       button on a row of its own.
 *       .dlg-links      the minor ways out, as quiet text under a rule
 */
export const DIALOG_CSS = `
  /* On the Hud's layer scale (Hud.tsx): over every sheet, under the
     toasts — "Replay saved" answers a button on an end card, so it has to
     read over the scrim. The editor's notices sit at 36 for the same
     reason. Fixed rather than absolute: the briefing renders from inside
     the HUD's left rail, and an absolute inset: 0 would size it to that
     column instead of the screen. */
  #ui .dlg-scrim {
    position: fixed; inset: 0; z-index: 35;
    display: grid; place-items: center;
    pointer-events: auto;
    background: rgba(6, 7, 6, 0.5);
    -webkit-backdrop-filter: blur(3px);
    backdrop-filter: blur(3px);
    animation: dlg-fade 0.16s ease-out;
  }
  #ui dialog.dlg::backdrop {
    background: rgba(6, 7, 6, 0.5);
    -webkit-backdrop-filter: blur(3px);
    backdrop-filter: blur(3px);
    animation: dlg-fade 0.16s ease-out;
  }
  /* Border-box, so the width is the whole card and a phone keeps a margin
     either side. --screen-w/h are the Hud's zoom-corrected viewport (see
     its "One size on every screen"); the editor is never zoomed, so plain
     viewport units stand in there. Scrolls rather than spilling off a
     short screen: a phone held sideways has under 400px of height. #ui's
     pointer-events: none inherits even into the top layer, so the card
     opts back in. */
  #ui .dlg {${WOOD_TOKENS}
    position: relative;
    box-sizing: border-box;
    width: min(440px, calc(var(--screen-w, 100vw) - 32px));
    max-height: calc(var(--screen-h, 100vh) - 24px);
    overflow-y: auto;
    padding: 30px 28px 24px;
    text-align: center;
    pointer-events: auto;
    color: var(--parchment);
    font: 800 15.5px/1.5 'Nunito', system-ui, sans-serif;
    background:
      radial-gradient(ellipse 80% 55% at 50% 0%, var(--dlg-glow, transparent), transparent 70%),
      linear-gradient(rgba(34, 27, 21, 0.95), rgba(20, 16, 12, 0.96));
    border: 1px solid rgba(255, 244, 220, 0.11);
    border-radius: 20px;
    box-shadow:
      inset 0 1px 0 rgba(255, 244, 220, 0.07),
      0 30px 80px rgba(0, 0, 0, 0.55),
      0 4px 16px rgba(0, 0, 0, 0.35);
    animation: dlg-in 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  #ui .dlg.win { --dlg-glow: rgba(255, 196, 90, 0.18); }
  #ui .dlg.loss { --dlg-glow: rgba(214, 90, 60, 0.16); }
  #ui .dlg:focus { outline: none; }

  #ui .dlg-eyebrow {
    margin: 0 0 10px;
    font: 900 12px/1.2 'Nunito', system-ui, sans-serif;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #f0b54a;
  }
  #ui .dlg h1 {${COMIC_LETTERING}
    margin: 0;
    font-size: 40px;
    line-height: 1.05;
    letter-spacing: 0.01em;
  }
  /* Balanced, so a two-line sentence breaks in the middle rather than
     leaving its last word alone on a line. */
  #ui .dlg p {
    margin: 10px 0 0;
    color: rgba(255, 233, 194, 0.82);
    text-wrap: balance;
  }

  /* Equal shares of a row, but never narrower than the label: the basis
     is 0 so the buttons on a row come out the same width, and the
     min-width is what wraps a row that cannot hold its labels. A lone
     button keeps its own size rather than stretching across the card. */
  #ui .dlg-actions {
    display: flex; flex-wrap: wrap; justify-content: center;
    gap: 14px 12px;
    margin-top: 24px;
  }
  #ui .dlg-actions button {${CHUNKY_SMALL}${CHUNKY_STONE}
    flex: 1 1 0;
    min-width: fit-content;
    min-height: 0;
    padding: 9px 16px 11px;
    border-radius: 14px;
    font: 400 19px/1 var(--comic), sans-serif;
    white-space: nowrap;
  }
  #ui .dlg-actions button.primary {${CHUNKY_GOLD}}
  #ui .dlg-actions button.block { flex-basis: 100%; }
  #ui .dlg-actions button:only-child { flex: 0 0 auto; min-width: 180px; }
  ${chunkyButton('#ui .dlg-actions button')}

  #ui .dlg-links {
    display: flex; flex-wrap: wrap; justify-content: center;
    gap: 0 20px;
    margin-top: 20px; padding-top: 10px;
    border-top: 1px solid rgba(255, 233, 194, 0.1);
  }
  /* Restated under the pointer too: the HUD's glass hover would otherwise
     paint a button face behind the words. */
  #ui .dlg-links button,
  #ui .dlg-links button:hover:not(:disabled) {
    min-height: 36px;
    padding: 4px 2px;
    background: none;
    border: none;
    font: 800 13.5px/1.2 'Nunito', system-ui, sans-serif;
    color: rgba(255, 233, 194, 0.6);
  }
  #ui .dlg-links button:hover:not(:disabled) { color: var(--cream); }

  /* The ink outline the chunky buttons wear is invisible on the dark card,
     so the ring is cream. */
  #ui .dlg button:focus-visible {
    outline: 2px solid var(--cream);
    outline-offset: 3px;
  }

  /* A phone, either way up: a title that keeps to one line upright, and
     sideways — under 400px of height — a card that keeps its links on
     screen instead of scrolling them out of sight under the buttons. */
  @media ${COMPACT} {
    #ui .dlg { padding: 22px 20px 16px; }
    #ui .dlg h1 { font-size: 34px; }
    #ui .dlg-actions { margin-top: 18px; }
    #ui .dlg-links { margin-top: 14px; padding-top: 6px; }
  }

  @keyframes dlg-fade { from { opacity: 0; } }
  @keyframes dlg-in { from { opacity: 0; transform: translateY(10px) scale(0.97); } }
  @media (prefers-reduced-motion: reduce) {
    #ui .dlg-scrim, #ui .dlg, #ui dialog.dlg::backdrop { animation: none; }
  }
`;
