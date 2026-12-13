---
title: Why we made SORANOBORI's platforms bigger
date: 2026-12-13
summary: It's a game about falling and climbing again, but the first prototype was so hard that players gave up before they ever fell. How we fixed platform sizes and built a slow difficulty slope.
image: img/games/soranobori/shots/en/05_the_long_fall.webp
---

SORANOBORI is about climbing a tower of floating junk all the way to the Moon. Its motto is "Fall, and climb from there." One wrong step and you drop tens of metres, along with all the progress you just made.

![Noboru in the middle of a long fall]({root}img/games/soranobori/shots/en/05_the_long_fall.webp)

## The first prototype was unclimbable

The very first prototype was for phones. The first piece of feedback, in short: the platforms are too short, it's too hard.

The round platforms in particular were far too small. We wanted people to enjoy the sting of a fall, but they couldn't even land on the platforms. They gave up before they ever fell. Frustration only turns into fun when you think "I can make it next time".

## What we changed

**Even the smallest platform is now big enough to land on.** Round platforms grew to at least the size of the blue platforms next to them.

**In exchange, it gets a little harder the higher you go.** The early climb feels good; further up, platforms shrink and gaps widen. In the last layer, even the blue platforms get noticeably smaller. Not a sudden wall, but a slow slope.

**"If you jump right, you can reach it" is checked by code.** Every platform layout is checked by an automated test that confirms each platform is within reach of a proper jump. Hard is fine. Impossible is not.

## After that

From there we rebuilt the game for Steam: co-op for up to four players who climb on each other's heads, the Daily Tower where everyone in the world takes on the same tower each day, and Oni mode, where you can't return to lit lanterns.

You can feel the early climb in the [browser demo]({root}play/soranobori/), which covers the first layer, Sunset Alley (up to 60 m). Fall, and climb from there.
