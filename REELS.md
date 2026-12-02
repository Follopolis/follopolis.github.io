# Reels, Shorts and videos

## Day 2

| File | Post it on | Length |
|---|---|---|
| `brand/follopolis-reel-day2.mp4` | Instagram Reel | 31 s |
| `brand/follopolis-short-day2.mp4` | YouTube Short | 30 s |
| `brand/follopolis-video-founders.mp4` | YouTube video (post on Day 3) | 82 s |

Publish the Day 2 city **before** posting, so people who look for the houses find them.

**Reel caption**
```
Your startup gets a FREE shop in my city 🏪

Day 1: one house.
Day 2: people moved in, and shop #1 opened 📍

The center is only for shops: 24 plots, 23 still free.
Want Plot 2?
👇 Comment your job + your business
e.g. Founder | Your Startup

Find your house: link in bio

#buildinpublic #founders #startup #smallbusiness #3dart
```

**Reel pinned comment**
```
Plot 2 is free 🏪 What's your business called?
```

**Short title:** `Plot 2 in my city is FREE. Who wants it? 🏪 #shorts`

**Short description**
```
Day 2 of Follopolis, the city built by its followers. Comment your job and your business right here, and I'll build it in the next update.

#shorts #buildinpublic #founders #startup
```

**Short pinned comment**
```
Plot 2 is free 🏪 What's your business called?
```

Accept requests on **both** YouTube and Instagram. Turn on the AI label on Instagram (the voice is AI).

## Founders launch (Reel, Short and YouTube video)

Three different videos aimed at founders and small-business owners. They have a voiceover, word-by-word captions, a music bed made for Follopolis (no copyright issues), and a new hook at every cut. They're in the `brand` folder (not uploaded to the website).

| File | Size | Length | Post it on |
|---|---|---|---|
| `brand/follopolis-reel-founders.mp4` | 1080×1920 | 33 s | **Instagram Reel** |
| `brand/follopolis-short-founders.mp4` | 1080×1920 | 35 s | **YouTube Short** |
| `brand/follopolis-video-founders.mp4` | 1920×1080 | 82 s | **YouTube video** |
| `brand/follopolis-thumbnail-founders.jpg` | 1280×720 | | Thumbnail for the YouTube video |

Shots of the big city are marked **PREVIEW · example city**, and the videos say the real city is on Day 1 with 0 shops. Keep that: founders check, and honesty builds trust.

**The offer the videos make** (keep these true when people comment):
- Comment `job | business | @handle` and they get a shop in the town square with their name on the sign, a link (if they send one) and a listing in the Shops tab.
- The town square has 24 plots, only for shops, first come first served. When it is full, new shops get a named sign at their home.
- It's free. Featured shops (you pick them in `admin.html`) get a gold sign.

### Instagram Reel

**Caption**
```
Founders 👀 free billboard for your startup?

I'm building a 3D city where every follower gets a house.
Add your business → your house becomes a SHOP 🏪

✅ your brand on the sign
✅ a link to your website
✅ listed in the city's shop directory
✅ first shops get the spots next to the town square

Shops so far: 0. Spot #1 is open.

👇 Comment: job | business | @handle
e.g. Founder | YourStartup | your handle

(The big city in the video is a preview. The real one is on Day 1.)

#founders #startup #entrepreneur #smallbusiness #buildinpublic #indiehackers #startuplife #saas #marketing #3dart
```

**Pinned comment**
```
Format 👉 Founder | YourStartup | your handle
First shop gets the spot right next to the town square 📍
```

**Cover:** about 1 second in, where the yellow "FOUNDERS 👀" title is clear.

### YouTube Short

- **Title:** `I'll put your startup in my city for free 🏙️ #shorts`
- **Description:**
  ```
  Every follower gets a house in Follopolis. Founders get a shop: your brand on the sign, a link to your site, and a spot on the map. Free.

  0 shops so far. Spot #1, next to the town square, is open.
  Comment on Instagram: job | business | @handle → https://instagram.com/follopolis
  See the city: https://follopolis.github.io

  #shorts #founders #startup #buildinpublic
  ```

### YouTube video

- **Title:** `I'm Building a City With My Followers (Founders Get a Free Shop)`
- **Thumbnail:** `brand/follopolis-thumbnail-founders.jpg`
- **Description:**
  ```
  Follopolis is a 3D city built by its followers. Follow and you get a house. Comment a job and your citizen goes to work. Run a startup or business? Your house becomes a shop, with your brand on the sign and a link to your website. Free.

  It's Day 2: seven citizens and one shop. The spots next to the town square go to whoever joins first.

  👉 Claim a spot: comment your job and your business, here or on Instagram https://instagram.com/follopolis
  🏙️ Explore the city: https://follopolis.github.io

  0:00 The idea
  0:11 How it works: 3 rules
  0:31 For founders: your free shop
  0:57 Where the city is today
  1:11 How to claim your spot

  #buildinpublic #founders #startup #citybuilder
  ```
- **Tags:** `follopolis, founders, startup marketing, free advertising, build in public, city builder, 3d city, small business, indie hackers, community`

### Posting order

1. **Day 1:** Instagram Reel. Reply to every comment in the first hour.
2. **Day 1, 3+ hours later:** YouTube Short.
3. **Day 2:** YouTube video. Put the Short's link in a pinned comment on the video, and the video in the Short's "related video".
4. **Next update:** build the first shop in `admin.html` and post it: "Shop #1 just opened 🏪 @theirhandle". Founders share posts about themselves, so this brings in the next ones.

### Changing or remaking these videos

The script (hooks, voiceover lines, camera shots) is `brand/promo/script.json`. After editing it, run these in the project folder:

```
python brand/frame_server.py
python brand/promo/tts.py
python brand/promo/record.py
python brand/promo/build.py
```

Run the first one in its own terminal and leave it running. The other three make the voiceover, record the frames in headless Chrome (about 3 minutes) and join everything into the MP4s.

---

## First reels and Shorts

Both videos are 1080×1920, silent, in the `brand` folder. Post the **same file** as an Instagram Reel and a YouTube Short.

| File | Length | Post it |
|---|---|---|
| `brand/follopolis-reel-day1.mp4` | 16 s | **First.** Today. |
| `brand/follopolis-reel-preview.mp4` | 18 s | Second. Tomorrow, or 3+ hours after the first. |

**Add a sound in the app.** Both apps let you pick a trending sound when posting. Reels with a trending sound get shown to more people. Keep the volume low so the text is the focus.

---

## Reel 1: Day 1

**Instagram caption**
```
Day 1 of Follopolis 🏘️

I'm building a city where every follower gets a house.
Right now it's just me, the Mayor 👑

🏠 Follow → your house appears tomorrow
💬 Comment a job → your citizen starts working
🏪 Got a business? Add it → free shop sign

Who's moving in first? 👇

#follopolis #citybuilder #lowpoly #3dart #indiedev
```

**Pinned comment** (post it yourself, then pin it)
```
Comment your dream job 👇 I'll build it tomorrow (first King or Wizard gets the only one 👑🧙)
```

**YouTube Short**
- Title: `Day 1: I'm building a city where every follower gets a house 🏘️ #shorts`
- Description:
  ```
  Follow and you get a house in Follopolis. Comment a job and your citizen starts working.
  Find your house: https://follopolis.github.io
  Instagram: https://instagram.com/follopolis
  #shorts #citybuilder #follopolis
  ```

---

## Reel 2: Preview (what 420 followers would build)

The corner says **PREVIEW**: it shows example citizens, not real followers. Keep it that way. It's honest, and people trust the page more.

**Instagram caption**
```
This is what happens when 420 people follow a page 🏘️ (preview)

Every follower = a house
Every comment = a job: baker 🥐 wizard 🧙 dragon tamer 🐉

The real city starts at 1 citizen. Yours could be house #2.
Follow to move in, comment your dream job 👇

#follopolis #citybuilder #lowpoly #3dart #indiedev
```

**Pinned comment**
```
What job should your citizen have? Weirdest one gets its own building 👀
```

**YouTube Short**
- Title: `What 420 followers build in my city (preview) 🏘️ #shorts`
- Description:
  ```
  Every follower gets a house. Every comment gets a job. This is a preview of where Follopolis is heading.
  Find your house: https://follopolis.github.io
  #shorts #citybuilder #follopolis
  ```

---

## After posting

- **Reply to every comment in the first hour.** Replies count as comments and push the reel to more people.
- **Next day:** add everyone who followed or commented in `admin.html`, publish, and post **Day 2** showing their new houses with their names.
- **Cover image:** pick the frame with the big title, so the grid looks clean.
