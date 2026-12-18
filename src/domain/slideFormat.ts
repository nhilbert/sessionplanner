/**
 * The slide format as data, for the agents' connector (docs/slides.md, sections 2 and 3): the rules an agent
 * needs to write markup, and every layout of the catalogue with its purpose, its structure and a complete
 * example that the sanitiser (slides.ts) leaves unchanged. Served by the MCP tool slide_format.
 */

import { drawDiagrams } from './diagram.ts'

export interface SlideLayoutDoc {
  layout: string
  /** What the layout is for. */
  use: string
  /** The markup the layout expects, in CSS-selector shorthand. */
  structure: string
  /** Modifier classes and optional parts. */
  options?: string
  /** How much the layout holds at its type size, measured on rendered slides under a full header (eyebrow, title, lead). */
  fits: string
  /** The app generates slides of this layout from the workshop (deck_outline); written only for a special case. */
  generated?: true
  example: string
}

export const SLIDE_FORMAT = {
  slide:
    'A slide is one <section class="slide LAYOUT"> in a small HTML subset, designed for 1280 × 720 (the host scales it). Inside: an optional <header> (div.eyebrow, h2 title, p.lead), one content block in the layout\'s structure, an optional <footer><span class="source">…</span></footer>. Title, section, statement, quote, break and closing slides have no header: title, section, statement and break put their text in div.text, quote in a blockquote with cite, closing directly in the section. The host adds the footer line, the logo and the theme; the slide must not contain them.',
  elements: 'section header footer div span h1 h2 h3 p ul ol li dl dt dd strong em br blockquote cite figure figcaption img table thead tbody tr th td aside code pre small sub sup; SVG: svg g path rect circle ellipse line polyline polygon text tspan title desc',
  attributes: 'class, role, aria-label; on img: src (asset:<hash> only), alt, width, height; in SVG: viewBox and the geometry and presentation attributes (x y width height r rx ry cx cy d points x1 y1 x2 y2 transform fill fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray text-anchor font-size opacity …)',
  forbidden: 'style, id, event handlers, script, iframe, links (a href), use, foreignObject, any external address, picture data in the markup. Everything else is removed on write, so read the slide back (slide_get) after writing it.',
  classes: {
    eyebrow: 'kicker above the title (div.eyebrow in the header or in div.text)',
    tag: 'a pill in front of an exercise title: <h2><span class="tag">Übung</span> Title</h2>',
    lead: 'the line under the title (p.lead)',
    source: 'the source in the footer (span.source) or a figcaption',
    takeaway: 'the one-line takeaway at the foot of a content slide (span.takeaway in the footer, before the source)',
    muted: 'quieter text',
    accent: 'highlighted text, a highlighted cell or box',
    todo: 'marks an element the author still has to check; the preview flags it',
  },
  formatting:
    'Formatting by hand overrides the theme for a word or a line and stays when the theme changes: a span with formatting classes and nothing else. Sizes fs-xs fs-s fs-l fs-xl (steps relative to the size the layout gives the text); colours accent c-accent-2 c-accent-3 c-accent-4 c-title c-text muted (places of the theme\'s palette, never literal colours); fw-normal for a word in a heading that should not be bold; strong and em for bold and italic. Example: <h2>Ein <span class="fs-l c-accent-2">lautes</span> Wort</h2>. Use it for the one word that has to stand out; the layout and the theme carry the slide, and text made larger may run over its edge.',
  build:
    'A slide can come on in stages while it is presented: the class build beside the layout (<section class="slide cards build">), and nothing else. The layout decides what a stage is: a point with its sub-points, a card, a step, a row of a table or an agenda, a side of a comparison, a box, a letter with its meaning, a text block beside a picture, the line under a statement, who said a quotation. The header and everything else stand from the start, a takeaway comes last; title, break, closing, figure, model, diagram and matrix slides have nothing to build. Everywhere but in a presentation the slide stands whole (thumbnails, print, PDF, PowerPoint). Use it only where the group should meet the points one at a time – a question before its answers, a sequence, a model part by part – never on every slide, and never to rescue a slide that holds too much.',
  svg: 'Colours in SVG come from the theme classes, never from literal values: fills f-accent f-accent-deep f-accent-2 f-accent-3 f-accent-4 f-surface f-surface-2 f-title f-bg; strokes s-accent s-line s-fg; text t t-small t-display t-on (on an accent fill). Draw simple shapes, matrices, pyramids, cycles and curves as SVG on a viewBox of about 1152 × 470; never as pictures.',
  pictures: 'A picture is <img src="asset:<hash>" alt="…">. Only hashes that already exist can be used: the theme\'s pool (theme_pool, by kind and with tags: photos where the layout crops the picture – a split\'s column, figure.full, picture cards, title, section and break slides; illustrations where it is shown whole – split.contain, a figure with its caption, cards.plain.contain, a title pic-whole or pic-small; icons for cards as img.icon; never one kind in the place of another). A list, a statement or a quote may carry one illustration beside its text (figure.aside > img as the slide\'s last element: whole, at the bottom right, the text then takes seven of the twelve columns, so about a third less fits): only an illustration whose tags fit what the slide says, never as decoration and never on every slide; none is better than one that does not fit, a pool slide or another slide (slide_get lists a slide\'s assets). Agents cannot upload pictures; write the slide without one or copy a pool slide.',
  text: 'The deck\'s language and words: German typographic quotes „…“, no emoji, no trailing period on titles, no ALL CAPS, one li per point, at most two list levels, two to five cards or steps per slide. Keep a slide to what its layout holds (every layout says what fits): about six to ten points, five cards, eleven agenda lines; split a slide rather than crowd it.',
  generated: 'The app generates the title slide, the agenda slide per day (with the computed times) and a break slide for every break without slides of its own, and shows them in the deck (deck_outline). Write a title, agenda, break or closing slide yourself only for a special case.',
  choosing: 'Pick the layout by what the slide does: one sentence that carries the slide is statement, parallel points are cards, a sequence is steps, letters with meanings are acronym, labelled boxes with guiding questions are canvas, a 2 × 2 is matrix, two to five entries as a pyramid, a cycle, overlapping circles, a core with rings, pillars or a hub are diagram (the app draws the shape), any other drawing is model, an exercise with task and steps is exercise, text beside a picture is split, one large figure with its evidence is number, two sides against each other are compare, dated points on a line are timeline, everything else that is text is list.',
}

const PICTURE = 'asset:3f2a9c1e5b7d4a6f'

export const SLIDE_LAYOUTS: SlideLayoutDoc[] = [
  {
    layout: 'title',
    use: 'the first slide of a workshop or day',
    structure: 'div.text > div.eyebrow + h1 + p.subtitle? + p.meta?; an optional figure > img. Where the picture stands is the variant, a class beside "title": pic-column (a column at the right edge, cut to the slide\'s height), pic-background (the whole slide under a dark gradient, the text light), pic-whole (shown whole in the right half, nothing cut: a logo, an illustration), pic-band (a band at the top), pic-small (small above the title), pic-none (no picture). Without the class the theme decides; a theme that sets its own title slide may show only some of them',
    generated: true,
    fits: 'a title of up to about 40 characters on three lines (the text block is 600 px wide), a subtitle, a meta line',
    example: '<section class="slide title"><div class="text"><div class="eyebrow">Teamtag · 10. November 2026</div><h1>Zusammenarbeit im neuen Team</h1><p class="subtitle">Beispiel GmbH</p><p class="meta">Bonn</p></div></section>',
  },
  {
    layout: 'section',
    use: 'a divider between topics',
    structure: 'div.text > div.eyebrow? + h1 + p.lead? + ul.list?; an optional figure > img after div.text, shown as a band across the top; an optional div.glyph with a large character (and a small caption) on the right',
    fits: 'a title of up to about 40 characters on two lines, a lead of one or two lines or three to five short points; with a picture one line of title and the lead',
    example: '<section class="slide section"><div class="text"><div class="eyebrow">Teil 2</div><h1>Feedback</h1><p class="lead">Wie wir einander sagen, was wir sehen</p></div></section>',
  },
  {
    layout: 'agenda',
    use: 'the plan of a day, numbered, with optional times or a picture',
    structure: 'ol.agenda > li > span.when? + span; or ol.blocks > li > div.head > h3 + span.when, then p; wrap ol.agenda and a figure in div.cols for a picture beside the list',
    options: 'span.break on a pause; ol.agenda.many for more than eight lines (eleven at most)',
    generated: true,
    fits: 'eight lines, eleven with .many; a row shows two lines of text at most and is cut there; the app gives a longer day, or one with long titles, a second agenda slide',
    example: '<section class="slide agenda"><header><h2>Agenda</h2></header><ol class="agenda"><li><span class="when">09:00</span><span>Ankommen und Erwartungen</span></li><li><span class="when">09:45</span><span>Rollen im Team</span></li><li><span class="when">10:45</span><span class="break">Pause</span></li><li><span class="when">11:00</span><span>Feedback geben</span></li></ol></section>',
  },
  {
    layout: 'break',
    use: 'a pause with its end time',
    structure: 'div.text > h1 + p.until (with the end time in strong); an optional figure > img on the right half',
    generated: true,
    fits: 'the word and the end time',
    example: '<section class="slide break"><div class="text"><h1>Pause</h1><p class="until">15 Minuten · <strong>bis 10:45</strong></p></div></section>',
  },
  {
    layout: 'closing',
    use: 'the last slide, on the theme\'s field colour',
    structure: 'div.logo (the theme\'s logo, empty element) + h1 + p',
    generated: true,
    fits: 'the logo, one line of thanks and one of farewell',
    example: '<section class="slide closing"><div class="logo"></div><h1>Danke für heute</h1><p>Bis zum nächsten Mal</p></section>',
  },
  {
    layout: 'statement',
    use: 'one sentence that carries the slide, a question for the group',
    structure: 'div.text > div.eyebrow? + p.big + p.sub?, then figure.aside > img? (an illustration beside the text)',
    options: 'div.text.long for a statement of more than about twelve words',
    fits: 'a sentence of up to about 14 words at full size; with div.text.long up to about 40 words; a sub of one or two lines',
    example: '<section class="slide statement"><div class="text"><div class="eyebrow">Leitfrage</div><p class="big">Was braucht dieses Team, um gut zu entscheiden?</p><p class="sub">Zwei Minuten still nachdenken, dann zu zweit austauschen</p></div></section>',
  },
  {
    layout: 'quote',
    use: 'a quotation with attribution',
    structure: 'blockquote > p + p.sub?, then cite, then figure.aside > img? (an illustration beside the text)',
    fits: 'a quotation of up to about 40 words, a sub of one line and the cite',
    example: '<section class="slide quote"><blockquote><p>Wer fragt, führt.</p><p class="sub">Eine Redewendung aus der Moderationspraxis</p></blockquote><cite>Überliefert</cite></section>',
  },
  {
    layout: 'list',
    use: 'bullet points, one or two levels; rules; literature; points with a heading each',
    structure: 'header, then ul.list or ol.list > li (a nested ul for a second level), then figure.aside > img? (an illustration beside the text; not with .two)',
    options: '.compact (smaller type, more points), .two (two columns), .rows (a strong heading at the start of each point)',
    fits: 'about ten one-line points, six of two lines; .compact thirteen short points; .rows six headed points; .two two columns of short points',
    example: '<section class="slide list"><header><h2>Regeln für heute</h2><p class="lead">Damit alle zu Wort kommen</p></header><ul class="list"><li>Ausreden lassen</li><li>Ich-Botschaften<ul><li>„Ich habe bemerkt …“ statt „Du immer …“</li></ul></li><li>Handys bleiben in der Tasche</li></ul></section>',
  },
  {
    layout: 'cards',
    use: 'two to five parallel points with heading and text, optional picture, number or short list',
    structure: 'header, then ul.cards.cols-N > li > img.icon? + div.eyebrow? + h3 + (p | ul.list)',
    options: '.numbered (a counter on each card), .plain (no surface, picture cropped to a band), .plain.contain (illustrations shown whole, labels aligned below), .picture (the picture fills the top of the card), .picture.contain (book covers); cols-2 to cols-5, default three',
    fits: 'in one row (two to five cards) a heading and three to five lines each; in two rows (up to six cards in three columns, eight in four) four lines each in three columns, three in four',
    example: '<section class="slide cards"><header><h2>Drei Arten von Feedback</h2></header><ul class="cards cols-3 numbered"><li><h3>Wertschätzung</h3><p>Was gut läuft und bleiben soll</p></li><li><h3>Coaching</h3><p>Was beim nächsten Mal anders gehen könnte</p></li><li><h3>Bewertung</h3><p>Wo jemand im Vergleich zur Erwartung steht</p></li></ul><footer><span class="source">Nach einem gängigen Feedbackmodell</span></footer></section>',
  },
  {
    layout: 'split',
    use: 'text beside a picture or diagram; a definition with an illustration',
    structure: 'header, then div.split > div.text (p.lead, p, p.small, h3, ul.list) + figure > img (or svg); the picture is a column to the right and bottom edges, cropped to fit; with .contain, a caption or an svg it stands whole on the ground',
    options: '.figure-left, .wide-text, .contain (a cut-out illustration, a diagram: shown whole, not cropped)',
    fits: 'the text column holds about 12 lines, or a lead and up to seven points; the figure takes the other column',
    example: '<section class="slide split"><header><h2>Was ich sehe und was andere sehen</h2></header><div class="split"><div class="text"><p class="lead">Vier Felder der Selbst- und Fremdwahrnehmung</p><ul class="list"><li>Öffentlich: beiden bekannt</li><li>Blinder Fleck: nur den anderen bekannt</li><li>Privat: nur mir bekannt</li></ul></div><figure><img src="' + PICTURE + '" alt="Vier Felder"></figure></div></section>',
  },
  {
    layout: 'figure',
    use: 'one large picture with a caption',
    structure: 'header?, then figure.main > img + figcaption?',
    options: '.full on the section for a picture that fills the slide',
    fits: 'one picture and a caption of one line',
    example: '<section class="slide figure"><header><h2>Das Ergebnis der Kartenabfrage</h2></header><figure class="main"><img src="' + PICTURE + '" alt="Pinnwand mit Karten"><figcaption>Foto vom Vormittag</figcaption></figure></section>',
  },
  {
    layout: 'exercise',
    use: 'an exercise: the task, its steps, optionally the facts',
    structure: 'header > h2 (span.tag + title) + p.lead (the question or goal), then div.exercise > ol.steps + aside.facts? > dl > dt + dd (Dauer, Format, Material)',
    options: 'the facts panel only with values the plan gives; without it the steps take the width',
    fits: 'with a title and a lead of one line each: up to eight one-line steps or five of two lines, and the facts panel with three or four entries; every further line of the title or the lead takes the room of one step',
    example: '<section class="slide exercise"><header><h2><span class="tag">Übung</span> Feedback in Dreiergruppen</h2><p class="lead">Jede Person gibt einmal Feedback, bekommt einmal Feedback und beobachtet einmal</p></header><div class="exercise"><ol class="steps"><li>Beobachtung schildern, ohne zu bewerten</li><li>Wirkung auf mich benennen</li><li>Wunsch für das nächste Mal</li></ol><aside class="facts"><dl><dt>Dauer</dt><dd>30 Minuten</dd><dt>Format</dt><dd>Dreiergruppen</dd><dt>Material</dt><dd>Beobachtungsbogen</dd></dl></aside></div></section>',
  },
  {
    layout: 'steps',
    use: 'a sequence or process, three to five steps',
    structure: 'header, then ol.flow > li > div.eyebrow? + h3 + p',
    options: 'ol.flow.plain without the arrows',
    fits: 'three to five steps with headings of one or two words; even in five columns about five short lines each',
    example: '<section class="slide steps"><header><h2>So läuft eine Retrospektive</h2></header><ol class="flow"><li><h3>Sammeln</h3><p>Was lief gut, was nicht</p></li><li><h3>Verstehen</h3><p>Muster hinter den Punkten finden</p></li><li><h3>Entscheiden</h3><p>Ein bis zwei Verbesserungen festlegen</p></li></ol></section>',
  },
  {
    layout: 'matrix',
    use: 'a 2 × 2 with axis labels',
    structure: 'header, then div.matrix > div.axis-y (two span) + div.cells (four div.cell > h3 + p) + div.axis-x (two span)',
    options: 'div.cell.accent',
    fits: 'four cells with a heading and up to four lines each; axis labels of one to three words',
    example: '<section class="slide matrix"><header><h2>Wichtig und dringend</h2></header><div class="matrix"><div class="axis-y"><span>Wichtig</span><span>Weniger wichtig</span></div><div class="cells"><div class="cell accent"><h3>Sofort</h3><p>Selbst erledigen</p></div><div class="cell"><h3>Planen</h3><p>Einen Termin setzen</p></div><div class="cell"><h3>Delegieren</h3><p>Abgeben</p></div><div class="cell"><h3>Lassen</h3><p>Streichen</p></div></div><div class="axis-x"><span>Dringend</span><span>Weniger dringend</span></div></div></section>',
  },
  {
    layout: 'acronym',
    use: 'letters and their meaning (GROW, VUCA, SCAMPER)',
    structure: 'header, then dl.acronym > div > dt (the letter) + dd > strong + span',
    options: '.compact for more than five letters',
    fits: 'up to six letters, seven with .compact, with one bold word and one short line each',
    example: '<section class="slide acronym"><header><h2>Ein gutes Ziel ist SMART</h2></header><dl class="acronym"><div><dt>S</dt><dd><strong>Spezifisch</strong><span>Was genau soll erreicht sein?</span></dd></div><div><dt>M</dt><dd><strong>Messbar</strong><span>Woran merken wir es?</span></dd></div><div><dt>A</dt><dd><strong>Attraktiv</strong><span>Wollen wir das wirklich?</span></dd></div><div><dt>R</dt><dd><strong>Realistisch</strong><span>Geht das mit unseren Mitteln?</span></dd></div><div><dt>T</dt><dd><strong>Terminiert</strong><span>Bis wann?</span></dd></div></dl></section>',
  },
  {
    layout: 'canvas',
    use: 'a grid of labelled boxes with guiding questions',
    structure: 'header, then div.canvas.cols-N > div.box > h3 + p',
    options: 'div.box.wide (two columns), div.box.tall (two rows), div.box.accent; cols-2 to cols-4, default three',
    fits: 'up to nine boxes: with six boxes about five short lines each, with nine three',
    example: '<section class="slide canvas"><header><h2>Team-Canvas</h2></header><div class="canvas cols-3"><div class="box accent"><h3>Zweck</h3><p>Wofür gibt es uns?</p></div><div class="box"><h3>Rollen</h3><p>Wer macht was?</p></div><div class="box"><h3>Regeln</h3><p>Wie arbeiten wir zusammen?</p></div><div class="box wide"><h3>Nächste Schritte</h3><p>Was tun wir bis zum nächsten Treffen?</p></div><div class="box"><h3>Stärken</h3><p>Was können wir besonders gut?</p></div></div></section>',
  },
  {
    layout: 'diagram',
    use: 'two to five entries as a shape: layers that build on each other (pyramid), a cycle with an open middle (cycle), sets that overlap (venn), a core with what surrounds it (onion), what carries a whole (pillars), one thing and what belongs to it (hub)',
    structure: 'header, then div.diagram.SHAPE > ol > li > h3 + p?, and p.core? after the list; SHAPE is pyramid, cycle, venn, onion, pillars or hub',
    options: 'p.core is the word in the middle of a cycle or a hub, where the circles of a venn meet, on the roof of the pillars; pyramid and onion have none. The app draws the shape from the number of li and puts the drawing (an svg) and the class n-N into the div: write the list only, never the svg, and change the shape by its class',
    fits: 'two to five entries with a heading of one to three words and one line of text, two lines at most; the pyramid reads from the top, the onion from the outside in, cycle, venn and hub clockwise',
    example: drawDiagrams('<section class="slide diagram"><header><h2>Fünf Dysfunktionen eines Teams</h2></header><div class="diagram pyramid"><ol><li><h3>Ergebnisse</h3><p>Das eigene Ansehen zählt mehr als das gemeinsame Ziel</p></li><li><h3>Verantwortung</h3><p>Niemand erinnert die anderen an ihre Zusagen</p></li><li><h3>Verbindlichkeit</h3><p>Entscheidungen bleiben vage</p></li><li><h3>Konflikte</h3><p>Künstliche Harmonie statt offener Debatte</p></li><li><h3>Vertrauen</h3><p>Niemand zeigt sich verletzlich</p></li></ol></div><footer><span class="source">Nach Patrick Lencioni</span></footer></section>'),
  },
  {
    layout: 'model',
    use: 'a diagram as inline SVG: pyramid, cycle, curve, triangle',
    structure: 'header, then figure.model > svg (viewBox about 0 0 1152 470, role="img", aria-label) + figcaption?',
    options: 'shapes with the fill classes, labels as text with the text classes; written out with closing tags',
    fits: 'a drawing on a 1152 × 470 canvas with up to about eight short labels; longer text goes into the figcaption',
    example: '<section class="slide model"><header><h2>Drei Ebenen eines Konflikts</h2></header><figure class="model"><svg viewBox="0 0 1152 470" role="img" aria-label="Pyramide mit drei Ebenen"><polygon class="f-accent" points="576,20 416,170 736,170"></polygon><polygon class="f-accent-2" points="396,190 256,320 896,320 756,190"></polygon><polygon class="f-surface-2" points="236,340 96,460 1056,460 916,340"></polygon><g class="t-display" text-anchor="middle"><text class="t-on" x="576" y="130">Sache</text><text x="576" y="270">Beziehung</text><text x="576" y="415">Werte</text></g></svg><figcaption>Je tiefer die Ebene, desto länger dauert die Klärung</figcaption></figure></section>',
  },
  {
    layout: 'table',
    use: 'a small table',
    structure: 'header, then table > thead + tbody; footer with the source',
    options: 'table.compact for more rows; td.good and td.bad for a verdict',
    fits: 'a header row and about nine rows of short cells, ten with .compact; three or four columns',
    example: '<section class="slide table"><header><h2>Zwei Wege zur Entscheidung</h2></header><table class="compact"><thead><tr><th></th><th>Konsens</th><th>Konsent</th></tr></thead><tbody><tr><td><strong>Frage</strong></td><td>Sind alle dafür?</td><td>Hat jemand einen schwerwiegenden Einwand?</td></tr><tr><td><strong>Tempo</strong></td><td class="bad">Langsam</td><td class="good">Zügig</td></tr></tbody></table><footer><span class="source">Eigene Darstellung</span></footer></section>',
  },
  {
    layout: 'number',
    use: 'one large figure with its unit and one line of evidence; two to four figures side by side',
    structure: 'header, then ul.numbers > li > p.value + p.label; one to four li',
    fits: 'one figure of up to about eight characters with a label of one or two lines; two to four figures with a label of one line each',
    example: '<section class="slide number"><header><h2>Wie viel Zeit geht in Besprechungen?</h2></header><ul class="numbers"><li><p class="value">37 %</p><p class="label">der Arbeitswoche einer Führungskraft sind Besprechungen</p></li></ul><footer><span class="source">Beispielzahl, eigene Erhebung</span></footer></section>',
  },
  {
    layout: 'compare',
    use: 'two columns against each other: before and after, option A and B, pro and contra',
    structure: 'header, then div.compare > div.side × 2 > h3 + p? + ul.list?',
    fits: 'a heading, a line and up to six short points per side',
    example: '<section class="slide compare"><header><h2>Linear oder zirkulär?</h2></header><div class="compare"><div class="side"><h3>Linear</h3><ul class="list"><li>Ursache führt zu Wirkung</li><li>Die Leitfrage: „Wer war’s?“</li><li>Lösung: Ursache beseitigen</li></ul></div><div class="side"><h3>Zirkulär</h3><ul class="list"><li>Verhalten erzeugt Verhalten</li><li>Die Leitfrage: „Was erhält das Muster?“</li><li>Lösung: an einer Stelle anders reagieren</li></ul></div></div></section>',
  },
  {
    layout: 'timeline',
    use: 'three to six dated points on one line: a change process, a history, a roadmap',
    structure: 'header, then ol.timeline > li > div.eyebrow (the date) + h3 + p?',
    fits: 'three to six points with a date, a heading of one to three words and a line or two of text',
    example: '<section class="slide timeline"><header><h2>Der Weg bis zum Teamtag</h2></header><ol class="timeline"><li><div class="eyebrow">März</div><h3>Auftrag</h3><p>Klärung mit der Geschäftsführung</p></li><li><div class="eyebrow">Mai</div><h3>Interviews</h3><p>Zwölf Gespräche im Team</p></li><li><div class="eyebrow">Juni</div><h3>Rückspiegelung</h3><p>Muster und Hypothesen</p></li><li><div class="eyebrow">Heute</div><h3>Teamtag</h3><p>Vereinbarungen für das nächste halbe Jahr</p></li></ol></section>',
  },
]
