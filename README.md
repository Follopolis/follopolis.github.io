# Follopolis: the city built by its followers

A 3D city website where every Instagram follower gets a home and every comment gives them a job.

## What's in this folder

| File | What it is |
|---|---|
| `index.html` | The website (the 3D city) |
| `admin.html` | Your daily update tool. Only you use it. |
| `js/config.js` | City name, Instagram handle, website address. **Edit this first.** |
| `js/data.js` | All the citizens. `admin.html` makes a new one each day. |
| `js/jobs.js` | Which jobs go to which building |
| `brand.html` | Makes your YouTube banner and profile picture from the real city |
| `img/logo.svg` | The logo (app icon). `img/favicon.svg` is the simplified version for browser tabs. |
| `img/og-image.png` | The preview card that shows when someone shares the website link |
| `INSTAGRAM-KIT.md` | Bio, launch posts, daily routine, captions |
| `CHANNEL-SETUP.md` | Setting up Instagram, YouTube and GitHub as Follopolis |

## Where it lives

- **Website:** https://follopolis.github.io/
- **Code:** https://github.com/Follopolis/follopolis.github.io (public; GitHub Pages serves the `main` branch)
- **Instagram:** https://instagram.com/follopolis
- **YouTube:** https://youtube.com/@Follopolis

The city launched on Day 1 with one citizen: @follopolis, the Mayor.

## Every day

1. Open `admin.html` (double-click it) and do steps 1–5.
2. Click **Download data.js** and move it into the `js` folder, replacing the old one.
3. Publish it. Either run this in this folder:
   ```
   git commit -am "Day 2" && git push
   ```
   or on GitHub open the `js` folder → **Add file → Upload files** → drop in the new `data.js` → **Commit changes**.

The website updates within a few minutes.

The full routine (recording and posting) is in `INSTAGRAM-KIT.md`.

## Logo files

`brand/` (not uploaded) holds the exports: `follopolis-profile-1080.png` (profile picture for Instagram and YouTube), `follopolis-logo-1024.png`, and the logo + name lockups for dark and light backgrounds. The logo (a little town on a floating island) is drawn by `python brand/concepts/island.py .`, which writes `img/logo.svg` and `img/favicon.svg`. After changing it, run `python brand/export-logo.py .` to remake the PNGs and website icons.

## Testing on your computer

`index.html` won't open by double-clicking (browsers block 3D code from local files). Run this in this folder and open http://localhost:8080:

```
python -m http.server 8080
```

`admin.html` works by double-clicking.

## Website features

- First-time visitors get a short welcome screen (how to join, Instagram and YouTube links). It shows once per browser, never on shared `?c=` links or inside `brand.html`.
- Instagram and YouTube buttons sit next to the city name. Both handles live in `js/config.js`.
- Sharing the link on WhatsApp, Instagram DMs or X shows a branded preview card.
- **The city is a grid of blocks.** Streets run between square blocks, with pavements, centre lines and a lamp on every corner. The middle block is the town square. Around it are districts: civic to the north (Town Hall, Castle, Police), work and tech to the west, sports to the east, and space, health, news and fun to the south. The Farm and the Air Base stand out in the countryside past the last street. Homes fill the neighbourhood blocks, twelve to a block in two rows facing the street. The four corners fill first, then the next ring of blocks out; the streets and the forest edge grow with them. A home number always means the same spot.
- **The town square is only for shops.** It has 20 plots round the four sides of the fountain, all facing in. People add a business in their job comment: `username: Baker | Luna's Bakes | @lunasbakes`. They get a shop with their name on the sign, next free shop number first. The first shops take one side each, so they spread round the square instead of sitting in a row; shop numbers never change. When all 20 are taken, new shops get a named sign at home. Featured shops (set in `admin.html`) get a gold sign.
- **Workplaces** each have their own block in their district (`DISTRICTS` in `js/city.js`), so nothing moves when a new one opens. A building appears when someone has that kind of job (see `js/jobs.js`); until then its block is a little park with a COMING SOON sign. Tap one to see who works there. People with a business work at their own shop instead.
- Homes are outside the square. Each person's home and plot numbers are saved in `js/data.js`, so nobody moves when others join or leave.
- Search a username or business name to fly to their house. A link like `?c=username` opens straight to them.
- Click any house to see who lives there.
- **Story card** button saves a 1080×1920 image for Instagram stories.
- Houses level up with comments: Hut → House (2) → Villa (5) → Mansion (10).
- Extras in `js/data.js`: `"level": 4` gives a house that size straight away (a gift), `"pet": "cat"` puts a cat by the door, `"party": true` throws a party at home that shows from across the city (balloons on the roof, a big disco ball, sweeping light beams, small fireworks, string lights and dancing guests; the card says "Party host"), `"pool": true` adds a pool behind the house (a float ring, two swimmers, a diving board), `"house": "kerala"` swaps the house for a Kerala-style mansion (four wings with steep tiled roofs around a courtyard with a tulsi stand, a gabled porch on wooden pillars, coconut palms; a "PRIME MINISTER" sign if that's their job), `"car": "e30"` puts that person's red BMW E30 on the Car Meet turntable, `"opens": "hospital"` makes a workplace stand even when nobody works there yet (its card says who asked for it), and `"look": "radar"` or `"look": "rocket"` adds a doppler radar dome or a little rocket to a shop's roof, and `"piano": true` puts a grand piano on a round stage on the shop's roof, with its owner playing and glowing notes floating up.
- The Air Base (fighter pilots, tank crews, soldiers) keeps it simple: a runway, one jet parked beside it with its engine glowing, one jet that takes off every 50 seconds for laps around the city with a contrail, a Tiger II tank that patrols, tracks the jet and fires every 4 seconds, a squad of eight soldiers marching and two guards saluting, and, when someone's job there includes "President", a podium with a PRESIDENT sign, a waving President and a flag. A job with "General" adds a saluting general with five gold stars and a 5-STAR GENERAL sign; "B-2" (or bomber/stealth) adds a B-2 Spirit flying wing that circles the whole city high and slow; "radar" adds a four-engine radar plane with a spinning dish that circles the base, and a RADAR WING hangar with its captain at the door.
- The Music Stage is a nonstop concert: an LED screen with a live equalizer that names each person who works there, fireworks one after another, fire jets on the beat, lasers, sweeping spotlights, a disco ball, confetti, a band, and a crowd that jumps together on every drop.
- Day 7 workplaces: the **Stadium** (football, a black-and-gold STEELERS field with a crowd doing the wave and a pass always in the air), the **Ice Rink** (skaters going round, a hockey game in the middle), the **Car Meet** (a full lot, people hanging out, the host's car on a spinning turntable) and the **Newspaper** (The Follopolis Times, a printing press dropping fresh papers, a paper boy on a bike). The **Town Hall** shows a waving Prime Minister at a podium and a Vice President in a kebab costume when someone has those jobs, and the **Farm** gets a horse paddock when someone there works with horses. When someone's job is "King", the **Castle** becomes a royal palace (the King waving from the balcony, the royal flag, black and gold gates, sentry boxes and marching guards, a gold statue out front). A job with "secret agent" or "spy" puts an agent with a laptop beside the Air Base President, and a "soccer" job at the Stadium adds the league's best player juggling next to a gold trophy.
- Rare jobs: King, Queen, Wizard, Dragon tamer, Mayor. Only one person can have each.
- Day and night follow the viewer's clock (🌗 button to switch).
- 🎥 Reel mode: hides everything, shows a 9:16 frame and slowly spins the camera for screen recording. Press **R** or **Esc**.
- Animated: walking citizens, a flying dragon, a rocket that launches every minute, a windmill, a ghost, police lights and stage lights.
