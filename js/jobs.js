// Every job a follower comments is sorted into one of these buildings.
// Add words to `words` to send more jobs to a building. Anything unknown goes to the Workshop.
window.JOB_TYPES = [
  { id: "bakery",     label: "Bakery",         emoji: "🥐", about: "Bread, cakes and cookies for the whole city.", words: ["baker", "bread", "pastry", "cake", "donut", "cookie"] },
  { id: "fire",       label: "Fire Station",   emoji: "🚒", about: "Firefighters and rescuers.", words: ["fire", "rescue", "lifeguard"] },
  { id: "stadium",    label: "Stadium",        emoji: "🏈", about: "Footballers, coaches and the city league.", words: ["football", "soccer", "league", "quarterback", "coach", "athlete", "=sport", "sports", "striker", "goalkeeper"] },
  { id: "rink",       label: "Ice Rink",       emoji: "🏒", about: "Hockey players and skaters.", words: ["hockey", "skate", "skater", "skating", "=ice"] },
  { id: "carmeet",    label: "Car Meet",       emoji: "🚗", about: "Car people. A car meet every day.", words: ["=car", "=cars", "mechanic", "racer", "racing", "garage", "drift", "drifter"] },
  { id: "press",      label: "Newspaper",      emoji: "📰", about: "The Follopolis Times: editors, reporters and paper delivery.", words: ["newspaper", "news", "journalist", "journalism", "reporter", "editor", "press", "paperboy"] },
  { id: "tower",      label: "Wizard Tower",   emoji: "🧙", about: "Wizards, witches and anyone with magic.", words: ["wizard", "witch", "mage", "magic", "sorcer", "alchemist", "fortune"] },
  { id: "laserbase",  label: "Laser Base",     emoji: "⚡", about: "Next to the Air Base, and more advanced: laser turrets, a shield dome and a hover tank.", words: ["laser"] },
  { id: "airbase",    label: "Air Base",       emoji: "✈️", about: "Fighter pilots, tank crews and soldiers.", words: ["pilot", "jet", "tank", "soldier", "army", "military", "airforce", "aviat", "sniper", "commando"] },
  { id: "harbour",    label: "Harbour",        emoji: "⚓", about: "Sailors, fishers and pirates.", words: ["fish", "sailor", "pirate", "captain", "boat", "sea", "mermaid", "surf"] },
  { id: "farm",       label: "Farm",           emoji: "🌾", about: "Farmers, gardeners and plant people.", words: ["farm", "garden", "cow", "shepherd", "plant", "bee", "flower"] },
  { id: "hospital",   label: "Hospital",       emoji: "🏥", about: "Doctors, nurses and vets.", words: ["doctor", "nurse", "surgeon", "medic", "vet", "dentist", "therap"] },
  { id: "rocket",     label: "Launch Pad",     emoji: "🚀", about: "Astronauts, scientists and space people.", words: ["astronaut", "space", "rocket", "alien", "scien"] },
  { id: "haunted",    label: "Haunted House",  emoji: "👻", about: "Ghosts, vampires and zombies.", words: ["ghost", "vampire", "zombie", "spook", "demon", "necro", "grave"] },
  { id: "castle",     label: "Castle",         emoji: "👑", about: "Kings, queens and knights.", words: ["king", "queen", "prince", "royal", "knight", "guard", "lord", "duke", "ruler", "villain", "=doom"] },
  { id: "restaurant", label: "Restaurant",     emoji: "🍜", about: "Chefs, baristas and everyone who feeds the city.", words: ["chef", "cook", "waiter", "pizza", "sushi", "chai", "coffee", "barista", "food", "burger"] },
  { id: "school",     label: "School",         emoji: "📚", about: "Teachers, students and writers.", words: ["teacher", "student", "professor", "librar", "writer", "author", "poet", "tutor"] },
  { id: "police",     label: "Police Station", emoji: "🚓", about: "Police, detectives and lawyers.", words: ["police", "cop", "detective", "sheriff", "spy", "agent", "judge", "lawyer"] },
  { id: "dragon",     label: "Dragon Lair",    emoji: "🐉", about: "Dragon people. Careful.", words: ["dragon"] },
  { id: "stage",      label: "Music Stage",    emoji: "🎸", about: "Musicians, artists and creators.", words: ["music", "singer", "dj", "guitar", "rapper", "artist", "dancer", "actor", "painter", "streamer", "gamer", "youtuber", "influencer"] },
  { id: "townhall",   label: "Town Hall",      emoji: "🏛️", about: "The Mayor, the Prime Minister and the Vice President run the city from here.", words: ["mayor", "council", "minister", "=pm", "vice"] },
  { id: "tech",       label: "Tech Hub",       emoji: "💻", about: "Developers, AI engineers, designers and founders.", words: ["=ai", "=it", "=ux", "=ui", "engineer", "develop", "program", "coder", "coding", "software", "hacker", "data", "tech", "design", "robot", "inventor", "founder", "startup", "entrepreneur", "=ceo", "=cto", "web", "product"] },
  { id: "workshop",   label: "Workshop",       emoji: "🔨", about: "Every job that has no building of its own yet.", words: [] },
];

// Only one citizen can hold each of these. The first person to comment it gets it.
window.RARE_JOBS = ["king", "queen", "wizard", "dragon tamer", "mayor"];

window.jobType = function (job) {
  if (!job) return null;
  // Words match at the start of a word, so "baking" doesn't count as "king". A word starting with = must match exactly ("=ai" is not "air").
  const words = job.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  for (const t of window.JOB_TYPES) if (t.words.some(w => words.some(x => w[0] === '=' ? x === w.slice(1) : x.startsWith(w)))) return t;
  return window.JOB_TYPES[window.JOB_TYPES.length - 1];
};

// The town square has this many plots, and they are only for shops. Homes are in the neighbourhoods round about.
window.SHOP_PLOTS = 20;

// Gives every citizen a fixed `home` number, and every shop a fixed `plot` number (0-19) in the town square.
// Numbers are saved in data.js and never change, so nobody moves when someone else joins, opens a shop or leaves.
window.assignPlots = function (citizens) {
  const fill = (list, key, limit) => {
    const used = new Set(), missing = [];
    for (const c of list) {
      const n = c[key];
      if (Number.isInteger(n) && n >= 0 && n < limit && !used.has(n)) used.add(n);
      else { delete c[key]; missing.push(c); }
    }
    let n = 0;
    for (const c of missing) {
      while (used.has(n)) n++;
      if (n >= limit) break;      // the center is full: this shop stays at its owner's home
      c[key] = n; used.add(n);
    }
  };
  fill(citizens, 'home', Infinity);
  citizens.forEach(c => { if (!c.business) delete c.plot; });
  fill(citizens.filter(c => c.business), 'plot', window.SHOP_PLOTS);
};
