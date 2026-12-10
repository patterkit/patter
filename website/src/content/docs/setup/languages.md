---
title: Languages
description: Declare the languages a Patter project ships in, and find the translation loop on the production side.
sidebar:
  label: Languages
---

Patter is built to ship in multiple languages, and one rule keeps that manageable. **Writers
only ever see and edit the source language.** Translations live in their own files and never
clutter the writing surface. If you record voice, you record it in one language, and
translate the text and subtitles.

Setting that up takes one step. In **Project Settings ▸ Language**, list the languages you'll
ship and mark the **default** (the one writers author in). That's it, and from then on you
can export the project for translation at any point.

Everything that happens *after* setup is the running-the-project side, covered in
[Localisation](/production/localisation/). That means exporting for translators (JSON / Excel /
PO), importing the results back, the staleness tracking that survives rewrites, and the
choice between Embedded and IDs-only for how strings ship in the build.

> **Voice production?** The same source of truth feeds **Production ▸ Export Voice Script**
> (a recording script for actors) and the recording-status tracking in
> [Audio & recording](/production/audio/). Set those up once and writers get them for
> free.
