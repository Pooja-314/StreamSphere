// Synthetic demo catalogue. All titles, people and descriptions are fictional.
export const GENRES = ["Action", "Drama", "Comedy", "Sci-Fi", "Thriller", "Romance", "Animation", "Crime", "Adventure", "Nature"];

// Public sample videos (Blender Foundation open movies & Google sample clips, served from Google's public sample bucket).
const B = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/";
export const SAMPLE_VIDEOS = [
  { url: B + "BigBuckBunny.mp4", duration: 596 },
  { url: B + "ElephantsDream.mp4", duration: 653 },
  { url: B + "Sintel.mp4", duration: 888 },
  { url: B + "TearsOfSteel.mp4", duration: 734 },
  { url: B + "ForBiggerBlazes.mp4", duration: 15 },
  { url: B + "ForBiggerEscapes.mp4", duration: 15 },
  { url: B + "ForBiggerFun.mp4", duration: 60 },
  { url: B + "ForBiggerJoyrides.mp4", duration: 15 },
  { url: B + "ForBiggerMeltdowns.mp4", duration: 15 },
  { url: B + "SubaruOutbackOnStreetAndDirt.mp4", duration: 594 },
  { url: B + "WeAreGoingOnBullrun.mp4", duration: 47 },
  { url: B + "VolkswagenGTIReview.mp4", duration: 291 },
];

type T = [title: string, year: number, minutes: number, rating: string, genres: string[], synopsis: string, director: string];

export const MOVIES: T[] = [
  ["Neon Horizon", 2024, 128, "PG-13", ["Sci-Fi", "Action"], "A courier smuggles the last uncorrupted memory chip across a city where every billboard can read your thoughts.", "Mara Velasquez"],
  ["The Quiet Harbor", 2022, 112, "PG", ["Drama", "Romance"], "A retired lighthouse keeper and a marine biologist rebuild a fishing village after the factory closes.", "Thomas Ekwueme"],
  ["Last Train to Valden", 2023, 104, "PG-13", ["Thriller", "Crime"], "Eight strangers, one overnight train and a ledger that someone is willing to kill for before dawn.", "Ines Larsson"],
  ["Paper Kingdoms", 2021, 97, "G", ["Animation", "Adventure"], "An origami fox comes to life in a bookshop and leads two siblings through worlds folded from old maps.", "Kenji Morita"],
  ["Iron Meridian", 2025, 141, "PG-13", ["Action", "Adventure"], "A disgraced engineer must restart a continent-wide power grid while mercenaries race her to the core.", "Dev Raman"],
  ["Small Talk", 2020, 94, "PG-13", ["Comedy", "Romance"], "Two rival podcast hosts are forced to co-host a wedding livestream that goes wrong in every possible way.", "Priya Natarajan"],
  ["Cold Ledger", 2019, 118, "R", ["Crime", "Drama"], "An accountant discovers her firm launders money for a cartel and decides to audit them back.", "Samuel Okafor"],
  ["Echoes of Titan", 2024, 133, "PG-13", ["Sci-Fi", "Drama"], "A research crew on Saturn's largest moon receives radio messages sent from their own future.", "Lena Brandt"],
  ["The Long Weekend", 2023, 101, "PG-13", ["Comedy"], "Five college friends reunite at a rented cabin that turns out to be double-booked by a magician's convention.", "Carlos Mendes"],
  ["Glass Orchard", 2022, 109, "PG", ["Drama"], "Three generations of a family fight to keep their orchard alive through a decade of drought.", "Aiko Tanaka"],
  ["Redline Protocol", 2021, 115, "R", ["Action", "Thriller"], "A rogue AI hijacks a city's traffic network and only a sidelined negotiator can talk it down.", "Marcus Hale"],
  ["Starlight Diner", 2020, 99, "PG", ["Comedy", "Romance"], "A night-shift waitress and a stranded astronaut-in-training trade stories over endless pie.", "Rosa Delgado"],
  ["Beneath the Ice", 2025, 122, "PG-13", ["Thriller", "Sci-Fi"], "A drilling team in Antarctica breaches a sealed lake and finds lights moving in the dark.", "Olaf Nyberg"],
  ["The Cartographer", 2018, 126, "PG", ["Adventure", "Drama"], "In 1890 a young mapmaker joins an expedition to chart a river that appears on no official map.", "Helena Costa"],
  ["Pixel Hearts", 2023, 92, "G", ["Animation", "Comedy"], "Two video-game characters escape their arcade cabinet to find the kid who never finished their level.", "Jun Park"],
  ["Silent Witness", 2022, 111, "R", ["Crime", "Thriller"], "A deaf sketch artist is the only person who saw the face of a killer the police insist doesn't exist.", "Nadia Petrova"],
  ["Monsoon Letters", 2021, 117, "PG", ["Romance", "Drama"], "Letters found in a Kolkata attic reveal a love story that spans the partition and three continents.", "Arjun Mehta"],
  ["Overdrive", 2024, 108, "PG-13", ["Action"], "A stunt driver is blackmailed into one last getaway during a city-wide marathon.", "Tyler Brooks"],
  ["Hollow Point", 2019, 113, "R", ["Crime", "Action"], "Twin detectives on opposite sides of the law converge on the same heist from different directions.", "Grace Kim"],
  ["The Gardener's Code", 2020, 103, "PG", ["Drama", "Sci-Fi"], "A botanist engineers a plant that can store data and becomes the target of every tech giant.", "Omar Haddad"],
  ["Laugh Track", 2022, 96, "PG-13", ["Comedy"], "A sitcom writer wakes up living inside her own cancelled show and must write her way out.", "Bella Russo"],
  ["Skyfall Ridge", 2023, 119, "PG-13", ["Adventure", "Action"], "A search-and-rescue pilot goes missing over the mountains and her daughter leads the search.", "Ethan Cole"],
  ["Midnight Atlas", 2025, 124, "PG-13", ["Sci-Fi", "Adventure"], "Every night at midnight the stars rearrange into a map, and one teenager can read it.", "Sofia Alvarez"],
  ["Burning Bridges", 2018, 114, "R", ["Drama", "Crime"], "A union organizer and a factory owner's son form an alliance neither family will forgive.", "Patrick Doyle"],
  ["Moonlit Waltz", 2021, 105, "PG", ["Romance"], "A ballroom dance instructor and a grieving widower prepare for a competition neither expects to win.", "Clara Weiss"],
  ["Tiny Titans", 2024, 88, "G", ["Animation", "Adventure"], "A colony of ants defends its garden from a robotic lawnmower with ambitions of its own.", "Leo Fischer"],
  ["Northbound", 2020, 116, "PG-13", ["Thriller", "Drama"], "A truck driver picks up a hitchhiker who knows far too much about the cargo in the back.", "Hannah Lowe"],
  ["Static", 2023, 102, "R", ["Thriller", "Sci-Fi"], "A late-night radio host starts receiving calls from listeners describing events before they happen.", "Victor Ionescu"],
  ["Golden Hour", 2022, 98, "PG", ["Romance", "Comedy"], "A wedding photographer keeps capturing the same mysterious guest in every couple's photos.", "Maya Johnson"],
  ["Rogue Tide", 2025, 127, "PG-13", ["Action", "Adventure"], "A marine salvage crew finds a sunken submarine whose captain is still broadcasting.", "Daniel Reyes"],
  ["The Last Archivist", 2024, 121, "PG-13", ["Sci-Fi", "Drama"], "After the internet collapses, a librarian becomes the most wanted person on Earth.", "Yusuf Demir"],
  ["Sugar Rush", 2021, 91, "PG", ["Comedy", "Animation"], "A candy factory mascot must stop a sentient gumball from taking over the assembly line.", "Emily Chen"],
];

export const SERIES: T[] = [
  ["Signal & Noise", 2024, 52, "TV-MA", ["Thriller", "Crime"], "A cyber-crimes unit hunts a hacker collective that only strikes during live broadcasts. (8 episodes)", "Rachel Moore"],
  ["The Orchard House", 2023, 48, "PG-13", ["Drama"], "Four estranged siblings inherit a crumbling vineyard and the secrets buried beneath it. (10 episodes)", "Andre Laurent"],
  ["Deep Field", 2025, 55, "PG-13", ["Sci-Fi", "Adventure"], "The crew of a deep-space survey ship discovers their mission was never meant to return. (8 episodes)", "Kavya Iyer"],
  ["Office Hours", 2022, 24, "PG-13", ["Comedy"], "A chaotic community college faculty tries to survive a semester of budget cuts. (12 episodes)", "Ben Carter"],
  ["Precinct Nine", 2021, 45, "TV-MA", ["Crime", "Drama"], "Detectives in a forgotten precinct solve the cases the rest of the city ignores. (10 episodes)", "Lucia Romero"],
  ["Wildlands", 2024, 50, "PG", ["Adventure", "Drama"], "A family moves off-grid to the Canadian wilderness and learns what survival really costs. (8 episodes)", "Noah Bennett"],
  ["Heartline", 2023, 42, "PG-13", ["Romance", "Drama"], "Doctors at a busy city hospital navigate love, loss and twelve-hour shifts. (10 episodes)", "Isabel Santos"],
  ["Kingdom of Ash", 2025, 58, "TV-MA", ["Action", "Adventure"], "Rival heirs fight for a volcanic island kingdom as the mountain begins to wake. (8 episodes)", "Erik Johansson"],
  ["Doodle Town", 2022, 22, "G", ["Animation", "Comedy"], "Hand-drawn characters escape a sketchbook and cause mayhem in a small town. (13 episodes)", "Mina Sato"],
  ["Cipher", 2020, 47, "TV-MA", ["Thriller", "Sci-Fi"], "A cryptographer decodes a message that rewrites the rules of physics, and someone wants it back. (10 episodes)", "Felix Wagner"],
];

export const DOCUMENTARIES: T[] = [
  ["Planet Below", 2023, 89, "G", ["Nature"], "Deep-sea cameras reveal ecosystems thriving around volcanic vents where sunlight never reaches.", "Dr. Amelia Grant"],
  ["The Making of Machines", 2022, 76, "PG", ["Nature", "Drama"], "Inside the factories, labs and garages where the robots of the next decade are being built.", "Hiro Watanabe"],
  ["Rivers of Gold", 2024, 94, "PG", ["Nature", "Adventure"], "Following a single salmon run from the Pacific to a mountain stream and back to the sea.", "Claire Dubois"],
  ["Kitchen Confidential: Street Food", 2021, 68, "PG", ["Drama"], "Night-market cooks across Asia share the recipes and routines behind their legendary stalls.", "Raj Kapoor"],
  ["Code of the Cosmos", 2025, 82, "G", ["Nature", "Sci-Fi"], "Astronomers race to decode a repeating signal from a dying star 4,000 light years away.", "Dr. Nia Adeyemi"],
];

export const PLANS = [
  { code: "BASIC", name: "Basic", priceCents: 799, maxDevices: 1, maxQuality: "720p", tier: 1 },
  { code: "STANDARD", name: "Standard", priceCents: 1299, maxDevices: 2, maxQuality: "1080p", tier: 2 },
  { code: "PREMIUM", name: "Premium", priceCents: 1999, maxDevices: 4, maxQuality: "4K", tier: 3 },
];

export const ROLE_DEFS = [
  ["VIEWER", "Browse, watch, manage playlists and subscription"],
  ["CONTENT_EDITOR", "Create, edit and publish catalogue metadata"],
  ["MEDIA_OPS", "Upload media, monitor processing jobs and incidents"],
  ["SUBSCRIPTION_SUPPORT", "Look up subscriptions and troubleshoot playback access"],
  ["ADMIN", "Full platform administration"],
] as const;

/** DEVELOPMENT/DEMO CREDENTIALS ONLY — synthetic accounts, never use in production. */
export const DEMO_PASSWORD = "Demo@12345";
export const STAFF = [
  { email: "admin@streamsphere.test", name: "Ava Admin", role: "ADMIN" },
  { email: "editor@streamsphere.test", name: "Eli Editor", role: "CONTENT_EDITOR" },
  { email: "mediaops@streamsphere.test", name: "Mo Ops", role: "MEDIA_OPS" },
  { email: "support@streamsphere.test", name: "Sam Support", role: "SUBSCRIPTION_SUPPORT" },
];
const FIRST = ["Aarav", "Bianca", "Chen", "Diya", "Emeka", "Freya", "Gabriel", "Hana", "Ishaan", "Julia", "Kofi", "Lina"];
// plan per viewer: code = active, "EXPIRED:x" = lapsed, "CANCELED:x" = canceled, null = never subscribed
const VIEWER_PLANS = ["PREMIUM", "STANDARD", "BASIC", "PREMIUM", "STANDARD", "BASIC", "STANDARD", "PREMIUM", "EXPIRED:STANDARD", "EXPIRED:BASIC", "CANCELED:PREMIUM", null];
export const VIEWERS = FIRST.map((n, i) => ({ email: `viewer${String(i + 1).padStart(2, "0")}@streamsphere.test`, name: `${n} Viewer`, plan: VIEWER_PLANS[i] }));
