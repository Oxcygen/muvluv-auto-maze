# Muv-Luv Girls Garden X - Smart Maze Bot

> **⚠️ IMPORTANT — EROLABS Web Version Only**
> This script **ONLY works when playing directly on the EROLABS web version** in a desktop browser (e.g., Firefox/Chrome with Tampermonkey). It does **NOT** work on the Steam client, Android/iOS apps, or DMM/FANZA versions.

A lightweight Tampermonkey userscript that automates **Maze Dive** runs with smart decision-making.

## Features
- **Anti-Risky Pathfinding (1-Step Lookahead):** Avoids Risky Battles (`elite_battle`) and dead-end paths that force a Risky Battle on the next node.
- **Smart Relic Scorer:** Evaluates free post-battle relics by effect & rarity (prioritizes Skill Lv+, ATK, DMG, Override, X-tome, and sustain when HP is low; skips Risky-only relics).
- **Auto-Rest & Life Core Auto-Buy:** Automatically routes to Rest nodes or buys **Life Core (100% HP heal)** in mid-run shops whenever any unit drops below your configured `Heal<` HP% threshold. All other mid-run shop items are skipped to save Tatsumiya Ore for Tune-up.
- **Auto-Helper & KO Slot Replacement:** Prioritizes Helper nodes if 1 or more units are KO'd, recruits the highest-Power non-duplicate Helper, and automatically swaps them into empty KO slots without disturbing surviving squad members.
- **Auto Tune-up & Infinite Loop (`∞`):** Buys Daily limited items first, then upgrades Type Gear → Mining → Artifacts, with an optional `∞` loop that stops automatically once all non-daily upgrades for the selected area are maxed.

## Setup & Usage
1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser and [install this script](https://raw.githubusercontent.com/Oxcygen/muvluv-auto-maze/main/muvluv-smart-maze.user.js).
2. Open the **EROLABS web version** of the game and wait until the top-right panel shows `Token ready!`.
3. **First-time setup:** Start **1 manual Maze Dive run** so the script automatically captures your Party ID and Area.
4. Set your target **Area**, **`Heal<`** HP% threshold (recommended: `70–80%`), and number of **Runs** (or check **`∞`**).
5. Click **`🌀 Smart`** for full automation, or **`🛑 TuneUp`** to run once and pause at the Tune-up screen.

## Disclaimer
Use at your own risk. Automating game requests may violate the Terms of Service and can lead to account sanctions.
