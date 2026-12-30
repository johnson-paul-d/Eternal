// Hand-drawn doodles for the poster, as strokes in a 100 x 100 square, and the words that call for each one.
export const DOODLES = {
  star: 'M50 8 61 38 93 40 68 60 77 91 50 73 23 91 32 60 7 40 39 38Z',
  heart: 'M50 87C8 58 4 33 21 19 35 9 48 19 50 33 52 19 65 9 80 19 96 33 92 58 50 87Z',
  bulb: 'M36 67C20 54 19 22 50 20 81 22 80 54 64 67L62 77H38ZM40 85H60M45 93H55M50 3V11M13 17 20 24M87 17 80 24M3 47H12M97 47H88',
  bolt: 'M59 5 21 57H46L37 95 79 40H53Z',
  rocket: 'M50 5C71 22 73 48 64 71H36C27 48 29 22 50 5ZM42 37A8 8 0 1 0 58 37 8 8 0 1 0 42 37M33 55 17 75 36 71M67 55 83 75 64 71M43 79 41 91M50 79V97M57 79 59 91',
  trophy: 'M28 11H72L70 44C66 63 34 63 30 44ZM28 19C8 17 9 45 32 46M72 19C92 17 91 45 68 46M50 58V76M33 90H67L62 76H38Z',
  coffee: 'M17 36H71L66 86H23ZM70 44C93 42 91 71 67 69M32 27C25 18 39 14 32 5M50 27C43 18 57 14 50 5',
  music: 'M22 78A14 10 0 1 0 50 78 14 10 0 1 0 22 78M50 78V17L86 9V68M58 68A14 10 0 1 0 86 68 14 10 0 1 0 58 68M50 32 86 24',
  cool: 'M50 7A43 43 0 1 0 51 7M16 40H84M22 40C22 60 46 60 46 40M54 40C54 60 78 60 78 40M31 67C42 81 58 81 69 67',
  flame: 'M50 5C58 28 86 40 79 67 74 90 27 93 21 67 19 52 30 44 34 31 43 40 45 46 45 53 56 40 55 23 50 5Z',
  strong: 'M19 85C13 60 22 35 36 13L55 11 57 26 45 32 42 51C56 37 86 41 90 62 92 84 66 94 19 85ZM45 63C53 58 61 58 68 63',
  crown: 'M12 77 7 29 32 52 50 14 68 52 93 29 88 77ZM14 90H86',
  sun: 'M32 50A18 18 0 1 0 68 50 18 18 0 1 0 32 50M50 6V20M50 80V94M6 50H20M80 50H94M19 19 29 29M71 71 81 81M81 19 71 29M29 71 19 81',
  code: 'M31 25 7 50 31 75M69 25 93 50 69 75M59 13 41 87',
  bike: 'M5 68A19 19 0 1 0 43 68 19 19 0 1 0 5 68M57 68A19 19 0 1 0 95 68 19 19 0 1 0 57 68M24 68 40 40H66L76 68M40 40 50 68H24M66 40 50 68M34 32H48M62 26H74L66 40',
  target: 'M8 50A42 42 0 1 0 92 50 42 42 0 1 0 8 50M27 50A23 23 0 1 0 73 50 23 23 0 1 0 27 50M46 50A4 4 0 1 0 54 50 4 4 0 1 0 46 50',
  chat: 'M9 15H91V67H48L27 89 30 67H9ZM28 34H72M28 49H58',
  thumb: 'M13 46H32V91H13ZM32 50 50 11C66 11 63 28 59 42H89C93 60 87 91 78 91L32 88',
  plane: 'M5 48 95 7 66 92 46 60ZM46 60 95 7',
  peak: 'M3 87 36 24 55 58 66 40 97 87ZM26 43 36 52 46 43',
  sprout: 'M50 93V46M50 62C20 64 12 38 15 27 40 27 50 40 50 62M50 50C50 28 66 14 90 14 90 40 74 53 50 50',
  gift: 'M14 40H86V91H14ZM8 25H92V40H8ZM50 25V91M50 25C28 2 14 20 50 25 86 20 72 2 50 25',
  book: 'M50 22C36 9 18 11 7 16V83C22 76 38 78 50 89 62 78 78 76 93 83V16C82 11 64 9 50 22ZM50 22V89',
  clock: 'M50 8A42 42 0 1 0 51 8M50 25V52L69 63',
  gem: 'M26 13H74L95 40 50 93 5 40ZM5 40H95M36 40 50 93 64 40 50 13Z',
  chart: 'M8 91H94M19 91V63H34V91M44 91V47H59V91M69 91V31H84V91M10 45 38 25 54 33 89 6M74 5 89 6 89 21',
};

const MEANINGS = [
  ['heart', /love|heart|kind|friend|care|caring|sweet|miss|hug|dear|warm/i],
  ['crown', /king|queen|boss|legend|goat|leader|manager|captain|chief|royal/i],
  ['bulb', /idea|smart|clever|genius|brain|think|solve|solver|creative|sharp|mind/i],
  ['strong', /strong|power|beast|fearless|tough|brave|fight|strength|warrior/i],
  ['cool', /cool|style|swag|chill|calm|smile|funny|laugh|joke|humou?r|positive|vibe|pun/i],
  ['trophy', /win|champion|best|success|victory|award|number one|achiev/i],
  ['coffee', /coffee|tea|chai|biscuit|lunch|snack|cake|food|foodie|biryani|treat/i],
  ['music', /music|song|sing|dance|playlist|guitar|beat/i],
  ['code', /code|coding|tech|bug|ship|deploy|developer|software|computer|laptop|spreadsheet|data/i],
  ['bike', /bike|ride|rider|cycle|road trip/i],
  ['rocket', /launch|rocket|future|next|journey|new begin|beginning|dream|fly|soar/i],
  ['peak', /top|mountain|climb|trek|adventure|travel|peak/i],
  ['sun', /sun|shine|bright|morning|light|happy|happiness|joy/i],
  ['bolt', /energy|fast|quick|speed|spark|electric/i],
  ['flame', /fire|hot|lit|passion|rock ?star/i],
  ['book', /learn|teach|taught|teacher|mentor|guide|notes|lesson|wise/i],
  ['clock', /time|late|friday|monday|always|deadline|year/i],
  ['sprout', /grow|plant|growth|team|built|build/i],
  ['thumb', /thank|great|good|well done|respect|proud|support/i],
  ['target', /goal|focus|plan|aim|target/i],
  ['chat', /talk|listen|advice|honest|feedback|voice|question|story|stories/i],
  ['gift', /birthday|gift|surprise|party|celebrat/i],
  ['gem', /rare|gem|one of a kind|unique|special|gold/i],
  ['star', /star|amazing|awesome|super|hero|wow/i],
];
const SPARE = ['star', 'bolt', 'heart', 'sun', 'cool', 'rocket', 'thumb', 'gem', 'flame', 'target', 'plane', 'chart'];

/** Picks a doodle for each message by what it says, without repeating one more than it must. */
export function pickDoodles(messages) {
  const used = new Map();
  let spare = 0;
  return messages.map(({ text }) => {
    const fits = MEANINGS.filter(([, words]) => words.test(text)).map(([name]) => name);
    let name = fits.sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0))[0];
    if (!name || (used.get(name) ?? 0) > 0) {
      const free = SPARE.filter((s) => !used.get(s));
      name = free.length ? free[0] : SPARE[spare++ % SPARE.length];
    }
    used.set(name, (used.get(name) ?? 0) + 1);
    return name;
  });
}
