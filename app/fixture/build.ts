import { type Cinema, Film, type Listings, type Showing } from "../shared/listings.ts";
import { isEnglish } from "../shared/english.ts";
import { addDays, cinemaDay, madridIso } from "../shared/madrid.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * A `now` at 23:30 Madrid. No showing on today's cinema day starts after 22:45, so at this `now`
 * today has nothing left and tomorrow does ("Late at night"). Any `now` from 22:46 to 05:59 does
 * the same; an ordinary daytime `now` leaves today's later showings.
 */
export const LATE_NIGHT_NOW = new Date("2026-11-23T23:30:00+01:00");

/**
 * - `default`: fresh cinemas, one just under the stale limit and one past it.
 * - `all-stale`: every cinema last answered past the limit ("Showtimes are taking a break").
 *
 * "Everything marked seen" is client-side state, so the data needs nothing for it.
 */
export const FIXTURE_STATES = ["default", "all-stale"] as const;
export type FixtureState = (typeof FIXTURE_STATES)[number];

/** Hours since any source answered after which a cinema's showings are hidden (plan decision 3). */
export const STALE_HOURS = 36;

/** The day offset with no English original showing at all, only dubbed or other-audio ones. */
export const NO_ENGLISH_DAY = 4;

type Freshness = "fresh" | "nearly-stale" | "stale";

interface CinemaSpec extends Omit<
  Cinema,
  "place_id" | "lat" | "lng" | "published_through" | "checked_at"
> {
  position: readonly [lat: number, lng: number];
  /** Days after today it publishes through. Absent: it lists nothing at all. */
  through?: number;
  freshness?: Freshness;
}

/* prettier-ignore */
const CINEMA_TABLE = [
  { id: "aribau", name: "Mooby Aribau", short_name: "Aribau", chain: "Mooby", code: "Ri", neighborhood: "Eixample", description: "Multiplex off Plaça Universitat", position: [41.3861, 2.1626], website_url: "https://www.moobycinemas.com/aribau?setLang=en", coverage: "full", through: 20 },
  { id: "arenas", name: "Mooby Arenas", short_name: "Arenas", chain: "Mooby", code: "Ar", neighborhood: "Plaça d'Espanya", description: "Multiplex in the old bullring", position: [41.3763, 2.1493], website_url: "https://www.moobycinemas.com/arenas?setLang=en", coverage: "full", through: 20 },
  { id: "balmes", name: "Mooby Balmes", short_name: "Balmes", chain: "Mooby", code: "Ba", neighborhood: "Sant Gervasi", description: "Multiplex", position: [41.4072, 2.1386], website_url: "https://www.moobycinemas.com/balmes?setLang=en", coverage: "full", through: 20 },
  { id: "bosque", name: "Mooby Bosque", short_name: "Bosque", chain: "Mooby", code: "Bo", neighborhood: "Gràcia", description: "Multiplex", position: [41.4015, 2.1516], website_url: "https://www.moobycinemas.com/bosque?setLang=en", coverage: "full", through: 20 },
  // Presales after a gap too (`PRESALES`), as Mooby lists them.
  { id: "glories", name: "Mooby Glòries", short_name: "Glòries", chain: "Mooby", code: "Gl", neighborhood: "Poblenou", description: "Mall multiplex", position: [41.4054, 2.1929], website_url: "https://www.moobycinemas.com/glories?setLang=en", coverage: "full", through: 5 },
  // The cinema with no showings at all.
  { id: "sarria", name: "Mooby Sarrià", short_name: "Sarrià", chain: "Mooby", code: "Sa", neighborhood: "Sant Gervasi", description: "Multiplex", position: [41.3945, 2.1336], website_url: "https://www.moobycinemas.com/sarria?setLang=en", coverage: "full" },
  { id: "diagonal", name: "Cinesa Diagonal", short_name: "Diagonal", chain: "Cinesa", code: "Di", neighborhood: "Les Corts", description: "Multiplex", position: [41.3938, 2.1364], website_url: "https://www.cinesa.es/cines/diagonal/", coverage: "full", through: 20 },
  { id: "diagonal-mar", name: "Cinesa Diagonal Mar", short_name: "Diagonal Mar", chain: "Cinesa", code: "DM", neighborhood: "Diagonal Mar", description: "Mall multiplex", position: [41.4102, 2.2166], website_url: "https://www.cinesa.es/cines/diagonal-mar/", coverage: "full", through: 20 },
  { id: "som-multiespai", name: "Cinesa SOM Multiespai", short_name: "SOM", chain: "Cinesa", code: "SO", neighborhood: "Nou Barris", description: "Mall multiplex", position: [41.435, 2.1807], website_url: "https://www.cinesa.es/cines/som-multiespai/", coverage: "full", through: 20 },
  { id: "maquinista", name: "Yelmo La Maquinista", short_name: "La Maquinista", chain: "Yelmo", code: "Mq", neighborhood: "Sant Andreu", description: "Mall multiplex", position: [41.4408, 2.1983], website_url: "https://www.yelmocines.es/en/cartelera/barcelona/westfield-la-maquinista", coverage: "english_only", through: 8 },
  { id: "verdi", name: "Cines Verdi", short_name: "Verdi", chain: "Verdi", code: "Ve", neighborhood: "Gràcia", description: "Arthouse, original version since 1987", position: [41.404, 2.1569], website_url: "https://barcelona.cines-verdi.com", coverage: "full", through: 20 },
  { id: "verdi-park", name: "Verdi Park", short_name: "Verdi Park", chain: "Verdi", code: "VP", neighborhood: "Gràcia", description: "Verdi's sister, around the corner", position: [41.4045, 2.1575], website_url: "https://barcelona.cines-verdi.com", coverage: "full", through: 20 },
  { id: "renoir-floridablanca", name: "Renoir Floridablanca", short_name: "Floridablanca", chain: "Renoir", code: "Fb", neighborhood: "Sant Antoni", description: "Arthouse", position: [41.3819, 2.1623], website_url: "https://www.cinesrenoir.com/cine/renoir-floridablanca/cartelera/", coverage: "full", through: 20 },
  // Through day 2: a film ending today is exactly two days short of Last chance's edge, one ending tomorrow a day short.
  { id: "malda", name: "Cinema Maldà", short_name: "Maldà", chain: "Independent", code: "Ma", neighborhood: "Gòtic", description: "Tiny indie in an old arcade", position: [41.3832, 2.1739], website_url: "https://www.cinemamalda.com", coverage: "full", through: 2 },
  // A lower bound one day past tomorrow: Last chance is withheld for a film ending tomorrow.
  { id: "filmoteca", name: "Filmoteca de Catalunya", short_name: "Filmoteca", chain: "Independent", code: "Fi", neighborhood: "El Raval", description: "Catalonia's film archive: seasons and restorations", position: [41.3797, 2.1686], website_url: "https://www.filmoteca.cat/web/en/", coverage: "english_only", through: 2 },
  // Through day 3: a film ending tomorrow sits exactly on Last chance's two-day edge.
  { id: "girona", name: "Cinemes Girona", short_name: "Girona", chain: "Independent", code: "Gi", neighborhood: "Eixample", description: "Neighborhood indie", position: [41.3996, 2.1646], website_url: "https://www.cinemesgirona.cat", coverage: "full", through: 3 },
  { id: "espai-texas", name: "Espai Texas", short_name: "Texas", chain: "Independent", code: "Tx", neighborhood: "Gràcia", description: "Neighborhood cinema and theater", position: [41.402, 2.1636], website_url: "https://espaitexas.cat/", coverage: "full", through: 13, freshness: "nearly-stale" },
  { id: "zumzeig", name: "Zumzeig Cinecooperativa", short_name: "Zumzeig", chain: "Independent", code: "Zu", neighborhood: "Hostafrancs", description: "Cooperative indie", position: [41.3773, 2.145], website_url: "https://zumzeigcine.coop", coverage: "full", through: 9, freshness: "stale" },
  { id: "phenomena", name: "Phenomena", short_name: "Phenomena", chain: "Independent", code: "Ph", neighborhood: "Sagrada Família", description: "Cult films and classics on one big screen", position: [41.4091, 2.1718], website_url: "https://phenomena-experience.com", coverage: "full", through: 13 },
] as const satisfies readonly CinemaSpec[];

const SPECS: readonly CinemaSpec[] = CINEMA_TABLE;

type CinemaKey = (typeof CINEMA_TABLE)[number]["id"];

/** Day offsets past a cinema's `through` and a gap, on which it lists presales. */
const PRESALES: Partial<Record<CinemaKey, readonly number[]>> = { glories: [12, 17, 18, 19] };

const MULTIPLEXES = [
  "aribau",
  "arenas",
  "balmes",
  "bosque",
  "glories",
  "diagonal",
  "diagonal-mar",
  "som-multiespai",
] as const satisfies readonly CinemaKey[];

/** Every cinema that lists anything. */
const LISTING_CINEMAS = CINEMA_TABLE.filter((c) => "through" in c).map((c) => c.id);

/**
 * Showings of one film at one cinema: every `time` on every day offset from today. Days past the
 * cinema's `through` are dropped, as its sources have not published them, but for its presales.
 */
interface Run {
  cinema: CinemaKey;
  days: readonly number[];
  times: readonly string[];
  version?: Showing["version"];
  audio?: Showing["audio"];
  booking?: boolean;
}

type FilmSpec = Omit<Film, "showings"> & { runs: readonly Run[] };

function range(from: number, to: number, step = 1): number[] {
  const out: number[] = [];
  for (let d = from; d <= to; d += step) out.push(d);
  return out;
}

const EVERY_DAY = range(0, 20);

/** One run per cinema, all with the same days and times. */
function each(cinemaKeys: readonly CinemaKey[], run: Omit<Run, "cinema">): Run[] {
  return cinemaKeys.map((cinema) => ({ cinema, ...run }));
}

function hoursBefore(now: Date, hours: number): string {
  return new Date(Math.floor(now.getTime() / MINUTE) * MINUTE - hours * HOUR).toISOString();
}

function cinemas(today: string, now: Date, state: FixtureState): Cinema[] {
  const answered: Record<Freshness, string> = {
    fresh: hoursBefore(now, 1.5),
    "nearly-stale": hoursBefore(now, STALE_HOURS - 1),
    stale: hoursBefore(now, STALE_HOURS + 4),
  };
  return SPECS.map((spec): Cinema => {
    const { position, through, freshness, ...cinema } = spec;
    return {
      ...cinema,
      lat: position[0],
      lng: position[1],
      place_id: `ChIJfixture${spec.id.replaceAll("-", "")}`.padEnd(28, "0"),
      ...(through === undefined ? {} : { published_through: addDays(today, through) }),
      checked_at: answered[state === "all-stale" ? "stale" : (freshness ?? "fresh")],
    };
  });
}

/** Every optional film field except `showings`, each missing from exactly one film below. */
const OPTIONAL_FIELDS = [
  "tmdb_id",
  "imdb_id",
  "year",
  "runtime_minutes",
  "genres",
  "rating",
  "popularity",
  "tagline",
  "directors",
  "cast",
  "synopsis",
  "poster_path",
  "trailer_youtube_key",
  "previous_ids",
  "booking_url",
] as const;

/** Made-up films for the missing-field cards; none is a real title. */
const GAP_FILMS = [
  [
    "La casa de les set veus",
    "Cada habitació guarda un secret.",
    ["Marta Puig"],
    ["Joan Ribas", "Clara Mas"],
    "Una mestra de música hereta una casa on cada habitació sembla recordar una veu diferent.",
  ],
  [
    "The Quiet Harbour",
    "Some tides never leave.",
    ["Helen Marsh"],
    ["Tom Alder", "Ruth Calloway"],
    "When a ferry stops running, a harbour master and a stranded cellist uncover why the town stopped talking about 1987.",
  ],
  [
    "Noche sin relojes",
    "La ciudad nunca duerme del todo.",
    ["Lucía Ortega"],
    ["Andrés Molina", "Irene Cabrera"],
    "Una taxista y un relojero recorren Madrid en una noche en la que todos los relojes se detienen a las tres.",
  ],
  [
    "Fil de cendra",
    "Allò que crema, ensenya.",
    ["Pere Camps"],
    ["Anna Vilar", "Oriol Serra"],
    "Dues germanes tornen al poble del Pirineu per vendre el forn familiar i hi troben una carta sense remitent.",
  ],
  [
    "Salt",
    "Un estiu. Una decisió.",
    ["Nuria Fabra"],
    ["Quim Roca", "Laia Bosch"],
    "Durant un estiu a la costa, una nedadora jove s'enfronta a l'últim salt de la seva carrera.",
  ],
  [
    "The Last Lantern",
    "Follow the light home.",
    ["David Keane"],
    ["Maya Quinn", "Peter Holloway"],
    "A lighthouse keeper's daughter must guard the coast alone after a storm cuts the island off.",
  ],
  [
    "El jardín de Mateo",
    "Lo que se planta, vuelve.",
    ["Carmen Iglesias"],
    ["Pablo Serrano", "Elena Barros"],
    "Un anciano jardinero y su nieta intentan salvar un huerto urbano antes de que lleguen las excavadoras.",
  ],
  [
    "Les ales del Born",
    "Una ciutat, mil mirades.",
    ["Jordi Casals"],
    ["Sílvia Pons", "Max Torres"],
    "Un fotògraf i una guia turística segueixen les petjades d'un artista desaparegut pels carrers del Born.",
  ],
  [
    "Les hores petites",
    "Every lie has a second act.",
    ["Grace Whitfield"],
    ["Leo Hartman", "Isla Donnelly"],
    "A failing puppet theatre takes on one last tour, and its owner hides a debt from the whole company.",
  ],
  [
    "Tres días de lluvia",
    "Nadie sale igual.",
    ["Rafael Núñez"],
    ["Marina Ibáñez", "Gonzalo Ruiz"],
    "Tres desconocidos quedan atrapados en una estación de Galicia durante un temporal que no cesa.",
  ],
  [
    "El darrer tramvia",
    "Hi ha trens que no tornen.",
    ["Teresa Vives"],
    ["Eduard Gil", "Mireia Solà"],
    "La nit abans que es tanqui la línia, un conductor veterà recorre la ciutat amb els seus passatgers més fidels.",
  ],
  [
    "Blue Hour",
    "Between dusk and the truth.",
    ["Simon Ashby"],
    ["Nadia Frost", "Callum Reid"],
    "A translator is hired to interpret a private conversation she was never meant to understand.",
  ],
  [
    "La mar de dins",
    "Fins on arriba la memòria?",
    ["Eulàlia Ferré"],
    ["Pau Ventura", "Neus Armengol"],
    "Un pescador jubilat de Cadaqués torna a embarcar-se per trobar la barca que va perdre fa quaranta anys.",
  ],
  [
    "Un verano en Cádiz",
    "El sur también guarda silencios.",
    ["Inés Valverde"],
    ["Sergio Lara", "Paula Cordero"],
    "Una traductora vuelve a la casa de su infancia y descubre que su familia lleva años ocultando una venta.",
  ],
  [
    "Orchard Lane",
    "Home is the part you leave.",
    ["Fiona Briggs"],
    ["Owen Tate", "Hannah Pryce"],
    "Three siblings gather to sell their late mother's orchard and find a map of the village hidden in her recipes.",
  ],
] as const;

/** A film with every field present, then one removed per film: a card with a single gap. */
function filmsMissingOneField(year: number): FilmSpec[] {
  return OPTIONAL_FIELDS.map((field, i) => {
    const n = String(i + 1).padStart(2, "0");
    const [title, tagline, directors, cast, synopsis] = GAP_FILMS[i] ?? GAP_FILMS[0];
    const complete = {
      id: `9100${n}`,
      previous_ids: [`gap-test-${n}`],
      title,
      tmdb_id: Number(`9100${n}`),
      imdb_id: `tt91000${n}`,
      year,
      runtime_minutes: 95 + i,
      genres: ["Drama", "Mystery"],
      rating: { average: 6.5, votes: 120 },
      popularity: 20.5,
      tagline,
      directors: [...directors],
      cast: [...cast],
      synopsis,
      poster_path: `/fixtureGapTest${n}.jpg`,
      trailer_youtube_key: `fxGapTest${n}`,
    };
    const id = field === "tmdb_id" ? `gap-test-${n}-no-tmdb-id` : complete.id;
    const gap = Object.entries({ ...complete, id, showings: [] }).filter(([key]) => key !== field);
    return {
      ...Film.parse(Object.fromEntries(gap)),
      runs: [
        {
          cinema: MULTIPLEXES[i % MULTIPLEXES.length] ?? "balmes",
          days: range(2, 12, 2),
          times: ["19:00"],
          booking: field !== "booking_url",
        },
      ],
    };
  });
}

const FIRST_NAMES = [
  "Ada",
  "Biel",
  "Carla",
  "Dani",
  "Elna",
  "Ferran",
  "Gemma",
  "Hugo",
  "Irene",
  "Joan",
];
const LAST_NAMES = ["Abad", "Bosch", "Camps", "Duran", "Esteve", "Font"];
/** Sixty distinct names. */
const HUGE_CAST = LAST_NAMES.flatMap((last) => FIRST_NAMES.map((first) => `${first} ${last}`));

function films(year: number): FilmSpec[] {
  return [
    {
      id: "900001",
      title: "The Lighthouse Keeper's Daughter",
      tmdb_id: 900001,
      imdb_id: "tt9000001",
      year,
      runtime_minutes: 112,
      genres: ["Drama", "Romance"],
      rating: { average: 7.4, votes: 1830 },
      popularity: 84.2,
      tagline: "Every light needs a keeper.",
      directors: ["Morag Lennox"],
      cast: ["Isla Fraser", "Tom Achterberg", "Nell Okafor"],
      synopsis:
        "On a storm-bound island off the Scottish coast, a keeper's daughter takes over the light the winter her father falls ill.",
      poster_path: "/fixtureLighthouseKeeper.jpg",
      trailer_youtube_key: "fxLighthse1",
      runs: [
        { cinema: "balmes", days: EVERY_DAY, times: ["17:00", "21:00"], booking: true },
        { cinema: "verdi", days: EVERY_DAY, times: ["16:59", "20:59"] },
        { cinema: "maquinista", days: range(0, 8), times: ["19:30"] },
        { cinema: "diagonal-mar", days: EVERY_DAY, times: ["18:15"], version: "dubbed" },
      ],
    },
    {
      id: "900002",
      title: "El carrer de les acàcies",
      tmdb_id: 900002,
      imdb_id: "tt9000002",
      year: year - 1,
      runtime_minutes: 98,
      genres: ["Drama"],
      rating: { average: 6.9, votes: 212 },
      popularity: 12.5,
      tagline: "Tres generacions, un replà.",
      directors: ["Laia Puigdomènech"],
      cast: ["Montse Ferrer", "Jordi Bassols"],
      synopsis: "Three generations share one landing in Gràcia over the summer of the festa major.",
      poster_path: "/fixtureCarrerAcacies.jpg",
      runs: [
        { cinema: "verdi", days: EVERY_DAY, times: ["18:00"], audio: "other" },
        { cinema: "renoir-floridablanca", days: EVERY_DAY, times: ["20:30"], audio: "other" },
      ],
    },
    {
      // Horror: absent from days 3, 7 and 11, which have other showings.
      id: "900003",
      title: "Midnight at the Paradiso",
      tmdb_id: 900003,
      year: 1987,
      runtime_minutes: 91,
      genres: ["Horror", "Comedy"],
      rating: { average: 6.1, votes: 48 },
      popularity: 3.1,
      directors: ["Vic Delgado"],
      poster_path: "/fixtureMidnightParadiso.jpg",
      runs: [
        { cinema: "phenomena", days: range(0, 13, 2), times: ["22:00"], audio: "unknown" },
        { cinema: "phenomena", days: range(1, 13, 4), times: ["00:30"], audio: "unknown" },
        // 05:59 still belongs to the previous cinema day.
        { cinema: "phenomena", days: range(4, 12, 4), times: ["05:59"], audio: "unknown" },
      ],
    },
    {
      // Unmatched: no tmdb_id, no poster and nothing else.
      id: "mirall-trencat",
      title: "Mirall trencat",
      runs: [
        { cinema: "renoir-floridablanca", days: range(1, 6), times: ["19:00"], audio: "other" },
      ],
    },
    {
      id: "900005",
      title:
        "The Extraordinarily Long and Winding Account of How Everyone in the Village Came to Agree on Absolutely Nothing at All",
      tmdb_id: 900005,
      imdb_id: "tt9000005",
      year,
      runtime_minutes: 154,
      genres: ["Comedy"],
      rating: { average: 7.9, votes: 5400 },
      popularity: 151.7,
      tagline: "Nobody agrees. Everybody's right.",
      directors: ["Hamish Wren"],
      cast: ["Priya Nandakumar", "Owen Stiles", "Bea Holloway", "Ramón Ibarra", "Kit Marsh"],
      synopsis:
        "A parish council meeting about a bench runs, with interruptions, for three hundred years.",
      poster_path: "/fixtureLongWindingVillage.jpg",
      trailer_youtube_key: "fxLongWind2",
      runs: [
        { cinema: "balmes", days: EVERY_DAY, times: ["19:45"], booking: true },
        { cinema: "diagonal-mar", days: EVERY_DAY, times: ["19:45"], version: "dubbed" },
      ],
    },
    {
      // Starting soon: its first showing is three days out.
      id: "900006",
      title: "The Cartographer",
      tmdb_id: 900006,
      imdb_id: "tt9000006",
      year,
      runtime_minutes: 127,
      genres: ["Adventure", "Drama"],
      rating: { average: 7.1, votes: 96 },
      popularity: 40.3,
      tagline: "Some places are only on the map.",
      directors: ["Anouk Verhaegen"],
      cast: ["Sam Adeyemi", "Clara Lindqvist"],
      synopsis: "A mapmaker is sent to chart an island that the sea charts keep losing.",
      poster_path: "/fixtureCartographer.jpg",
      trailer_youtube_key: "fxCartogr3_",
      runs: [
        { cinema: "balmes", days: range(3, 20), times: ["20:00"], booking: true },
        { cinema: "verdi", days: range(3, 20), times: ["21:00"] },
      ],
    },
    {
      // Last chance: ends tomorrow, and both cinemas publish well past it.
      id: "900007",
      title: "Last Orders at the Kingfisher",
      tmdb_id: 900007,
      imdb_id: "tt9000007",
      year: year - 1,
      runtime_minutes: 104,
      genres: ["Comedy", "Drama"],
      rating: { average: 7.7, votes: 2210 },
      popularity: 18.9,
      tagline: "Time, gentlemen.",
      directors: ["Declan Moyes"],
      cast: ["Frank Doolan", "Maeve Corr"],
      synopsis: "The regulars of a Dublin pub get one last night before it closes for good.",
      poster_path: "/fixtureLastOrders.jpg",
      runs: [
        { cinema: "verdi", days: [0, 1], times: ["16:00", "21:15"] },
        { cinema: "renoir-floridablanca", days: [0, 1], times: ["17:30"] },
      ],
    },
    {
      id: "900008",
      previous_ids: ["paper-moons"],
      title: "Paper Moons",
      tmdb_id: 900008,
      imdb_id: "tt9000008",
      year,
      runtime_minutes: 88,
      genres: ["Animation", "Family"],
      rating: { average: 8.2, votes: 640 },
      popularity: 66.0,
      directors: ["Yuki Hara", "Ines Castell"],
      cast: ["Aiko Tamura", "Leo Brandt"],
      synopsis: "Two kids build a moon out of newspaper and have to keep it from getting wet.",
      poster_path: "/fixturePaperMoons.jpg",
      runs: [
        { cinema: "maquinista", days: range(0, 8), times: ["17:15"] },
        { cinema: "diagonal-mar", days: EVERY_DAY, times: ["16:30"], version: "dubbed" },
      ],
    },
    {
      // Ended: no showings, and no rating or popularity.
      id: "900009",
      title: "The Winter Ferry",
      tmdb_id: 900009,
      imdb_id: "tt9000009",
      year: year - 1,
      runtime_minutes: 101,
      genres: ["Drama"],
      directors: ["Signe Halvorsen"],
      synopsis: "The last ferry of the season leaves one passenger behind on purpose.",
      poster_path: "/fixtureWinterFerry.jpg",
      runs: [],
    },
    {
      // One film at 18 cinemas, in English at each and dubbed at the multiplexes.
      id: "900010",
      title: "Starfall: The Last Orbit",
      tmdb_id: 900010,
      imdb_id: "tt9000010",
      year,
      runtime_minutes: 143,
      genres: ["Science Fiction", "Adventure"],
      rating: { average: 7.2, votes: 98000 },
      popularity: 412.8,
      tagline: "The sky is falling. Slowly.",
      directors: ["Rhea Castellanos"],
      cast: ["Ines Calvo", "Dev Mahadevan", "Sunniva Holt"],
      synopsis: "A crew with eleven minutes of air argues about whose turn it is to say goodbye.",
      poster_path: "/fixtureStarfall.jpg",
      trailer_youtube_key: "fxStarfall4",
      runs: [
        ...each(LISTING_CINEMAS, { days: EVERY_DAY, times: ["19:00"] }),
        ...each(MULTIPLEXES, { days: EVERY_DAY, times: ["16:30"], version: "dubbed" }),
        { cinema: "aribau", days: EVERY_DAY, times: ["22:45"], booking: true },
      ],
    },
    {
      // A long title with an unbroken word, which no wrapping at spaces can fit on a phone.
      id: "900011",
      title: "Return to Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch: A Postcard",
      tmdb_id: 900011,
      imdb_id: "tt9000011",
      year: year - 2,
      runtime_minutes: 83,
      genres: ["Documentary"],
      rating: { average: 6.4, votes: 71 },
      popularity: 5.4,
      directors: ["Gwen Prothero"],
      cast: ["Gwen Prothero"],
      synopsis: "A postmistress reads the name of her village aloud, once, from start to finish.",
      poster_path: "/fixtureLlanfair.jpg",
      runs: [{ cinema: "verdi-park", days: range(2, 9), times: ["18:30"] }],
    },
    {
      // A cast list long enough to test where the cast stops.
      id: "900012",
      title: "The Ensemble",
      tmdb_id: 900012,
      imdb_id: "tt9000012",
      year,
      runtime_minutes: 168,
      genres: ["Drama", "Comedy"],
      rating: { average: 7.0, votes: 1320 },
      popularity: 31.0,
      tagline: "Sixty people, one wedding.",
      directors: ["Marta Quintana", "Pere Roig"],
      cast: HUGE_CAST,
      synopsis: "Everyone invited arrives at once.",
      poster_path: "/fixtureEnsemble.jpg",
      runs: [
        { cinema: "arenas", days: range(1, 14, 3), times: ["20:15"] },
        { cinema: "espai-texas", days: range(1, 13, 3), times: ["20:15"] },
      ],
    },
    {
      // Last chance, one showing left today (a 20:45 start), at a cinema publishing well past it.
      id: "900013",
      title: "Una sola funció",
      tmdb_id: 900013,
      imdb_id: "tt9000013",
      year,
      runtime_minutes: 89,
      genres: ["Drama"],
      rating: { average: 7.3, votes: 86 },
      popularity: 8.8,
      directors: ["Nuria Camps"],
      cast: ["Nuria Camps", "Pau Vidal"],
      synopsis: "A theatre company gives its only performance to an audience of one.",
      poster_path: "/fixtureUnaFuncio.jpg",
      runs: [{ cinema: "verdi-park", days: [0], times: ["20:45"] }],
    },
    {
      // Last chance, several showings over two days, all at one cinema.
      id: "900014",
      title: "Tres campanes per a Marcel",
      tmdb_id: 900014,
      imdb_id: "tt9000014",
      year: year - 1,
      runtime_minutes: 96,
      genres: ["Comedy", "Drama"],
      rating: { average: 7.6, votes: 301 },
      popularity: 14.2,
      tagline: "Una campana per cada mentida.",
      directors: ["Eloi Serra"],
      cast: ["Mar Bosch", "Quim Duran"],
      synopsis: "A bell-ringer in a small town announces three lies, one at a time.",
      poster_path: "/fixtureTresCampanes.jpg",
      runs: [{ cinema: "renoir-floridablanca", days: [0, 1], times: ["15:30", "18:00", "20:30"] }],
    },
    {
      // Last chance withheld: ends tomorrow, and its only cinema is english_only, so its day 2 is a lower bound.
      id: "900015",
      title: "The Quiet Season",
      tmdb_id: 900015,
      imdb_id: "tt9000015",
      year: year - 3,
      runtime_minutes: 119,
      genres: ["Drama"],
      rating: { average: 7.8, votes: 540 },
      popularity: 9.1,
      directors: ["Astrid Lindgaard"],
      cast: ["Nils Berg", "Tove Ekman"],
      synopsis: "A restoration of a winter film, shown once a day while the season lasts.",
      poster_path: "/fixtureQuietSeason.jpg",
      runs: [{ cinema: "filmoteca", days: [0, 1], times: ["19:00"] }],
    },
    {
      // Last chance at the edge, today: its cinema publishes exactly two days past today.
      id: "900016",
      title: "L'últim tramvia",
      tmdb_id: 900016,
      imdb_id: "tt9000016",
      year: year - 1,
      runtime_minutes: 92,
      genres: ["Drama"],
      rating: { average: 6.8, votes: 77 },
      popularity: 4.6,
      directors: ["Oriol Pons"],
      cast: ["Anna Ribes"],
      synopsis: "The last tram of the night takes the long way home.",
      poster_path: "/fixtureUltimTramvia.jpg",
      runs: [{ cinema: "malda", days: [0], times: ["21:30"] }],
    },
    {
      // Last chance withheld: ends tomorrow at a full-coverage cinema publishing one day past it.
      id: "900017",
      title: "A Day Short of Forever",
      tmdb_id: 900017,
      imdb_id: "tt9000017",
      year,
      runtime_minutes: 100,
      genres: ["Romance"],
      rating: { average: 6.6, votes: 150 },
      popularity: 7.7,
      directors: ["Ivo Marchetti"],
      cast: ["Lena Rossi", "Teo Greco"],
      synopsis: "Two strangers share one evening and plan the next.",
      poster_path: "/fixtureDayShort.jpg",
      runs: [{ cinema: "malda", days: [0, 1], times: ["19:30"] }],
    },
    {
      // Last chance at the edge, tomorrow: its cinema publishes exactly two days past tomorrow.
      id: "900018",
      title: "Dos dies de marge",
      tmdb_id: 900018,
      imdb_id: "tt9000018",
      year,
      runtime_minutes: 105,
      genres: ["Thriller"],
      rating: { average: 7.0, votes: 190 },
      popularity: 10.3,
      directors: ["Roser Vila"],
      cast: ["Jaume Prat", "Laia Roca"],
      synopsis: "A courier has two days to deliver a letter that is already late.",
      poster_path: "/fixtureDosDies.jpg",
      runs: [{ cinema: "girona", days: [0, 1], times: ["18:45"] }],
    },
    {
      // Only dubbed or other-audio showings, and only at cinemas that go stale.
      id: "900019",
      title: "La casa de los espejos",
      tmdb_id: 900019,
      imdb_id: "tt9000019",
      year,
      runtime_minutes: 110,
      genres: ["Mystery"],
      rating: { average: 6.7, votes: 410 },
      popularity: 15.0,
      directors: ["Carmen Olmos"],
      cast: ["Sara Nieto", "Raúl Vera"],
      synopsis: "An heir inherits a house where every mirror is turned to the wall.",
      poster_path: "/fixtureCasaEspejos.jpg",
      runs: [
        { cinema: "zumzeig", days: range(0, 9, 3), times: ["20:00"], audio: "other" },
        { cinema: "espai-texas", days: range(1, 13, 4), times: ["21:30"], version: "dubbed" },
      ],
    },
    ...filmsMissingOneField(year),
  ];
}

function showings(today: string, filmId: string, runs: readonly Run[]): Showing[] {
  return runs.flatMap((run) => {
    const through = SPECS.find((c) => c.id === run.cinema)?.through ?? -1;
    const listed = (offset: number) =>
      offset <= through || PRESALES[run.cinema]?.includes(offset) === true;
    return run.days.filter(listed).flatMap((offset) =>
      run.times
        .map((time): Showing => {
          const day = addDays(today, offset);
          const date = time < "06:00" ? addDays(day, 1) : day;
          const version = run.version ?? "original";
          const showing: Showing = {
            cinema_id: run.cinema,
            starts_at: madridIso(date, time),
            version,
            audio: run.audio ?? (version === "dubbed" ? "other" : "en"),
          };
          if (run.booking === true) {
            showing.booking_url = `https://www.moobycinemas.com/${run.cinema}/book/${filmId}/${date}/${time.replace(":", "")}`;
          }
          return showing;
        })
        .filter((s) => offset !== NO_ENGLISH_DAY || !isEnglish(s)),
    );
  });
}

/**
 * A hand-built, valid `v2` document whose showings start on the cinema day of `now` and run for
 * 21 days. The same `now` and `state` give the same document.
 *
 * Every state in the brief's table that lives in data is reachable: see `build.test.ts`, which
 * names the film or cinema for each. Use `LATE_NIGHT_NOW` for the late-night state.
 */
export function buildFixture(now: Date, state: FixtureState = "default"): Listings {
  const today = cinemaDay(now);
  const generatedAt = new Date(Math.floor(now.getTime() / MINUTE) * MINUTE - 60 * MINUTE);
  return {
    schema_version: 2,
    generated_at: generatedAt.toISOString(),
    cinemas: cinemas(today, now, state),
    films: films(Number(today.slice(0, 4))).map(({ runs, ...film }) => ({
      ...film,
      showings: showings(today, film.id, runs),
    })),
  };
}
