// ==UserScript==
// @name         Muv-Luv Girls Garden X - Smart Maze Bot
// @namespace    https://github.com/Oxcygen/muvluv-auto-maze
// @version      7.0.0
// @description  Smart Maze Dive automation with anti-risky lookahead pathfinding, relic scorer, auto-rest, Life Core auto-buy, helper auto-swap, and Tune-up auto-buyer.
// @author       Oxcygen
// @license      MIT
// @match        *://*.liminalprotocol.com/*
// @require      https://cdnjs.cloudflare.com/ajax/libs/msgpack-lite/0.1.26/msgpack.min.js
// @run-at       document-start
// @grant        none
// @updateURL    https://raw.githubusercontent.com/Oxcygen/muvluv-auto-maze/main/muvluv-smart-maze.user.js
// @downloadURL  https://raw.githubusercontent.com/Oxcygen/muvluv-auto-maze/main/muvluv-smart-maze.user.js
// ==/UserScript==

/*
 * DISCLAIMER:
 * This userscript automates Maze Dive API requests. Use at your own risk.
 * Automation may violate the game's Terms of Service and could result in account penalties.
 */

(function() {
    'use strict';

    const STORAGE_KEY = 'muvluv_smart_maze_v7_pub';

    let savedHeaders = null;
    let activeMode = null; // null | 'maze_full' | 'maze_stop'
    let initialSlots = [0, 1, 2, 3, 5]; // Default 5-slot formation layout

    function loadConfig() {
        const defaults = {
            partyId: null,
            area: 10,
            hpThreshold: 70,
            minimized: false
        };
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            return raw ? { ...defaults, ...JSON.parse(raw) } : defaults;
        } catch {
            return defaults;
        }
    }

    function saveConfig(partial) {
        const merged = { ...loadConfig(), ...partial };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
    }

    // ==========================================
    // 1. MULTI-CHUNK LZ4 DECOMPRESSOR & DECODER
    // ==========================================
    function lz4Decompress(src) {
        let dst = new Uint8Array(Math.max(src.length * 4, 65536));
        let s = 0, d = 0;
        const ensure = (n) => {
            if (d + n > dst.length) {
                const next = new Uint8Array(Math.max(dst.length * 2, d + n));
                next.set(dst);
                dst = next;
            }
        };
        while (s < src.length) {
            const token = src[s++];
            let litLen = token >> 4;
            if (litLen === 15) {
                let b;
                do { b = src[s++]; litLen += b; } while (b === 255);
            }
            ensure(litLen);
            for (let i = 0; i < litLen; i++) dst[d++] = src[s++];
            if (s >= src.length) break;
            const offset = src[s++] | (src[s++] << 8);
            let matchLen = (token & 0x0f) + 4;
            if (matchLen === 19) {
                let b;
                do { b = src[s++]; matchLen += b; } while (b === 255);
            }
            ensure(matchLen);
            let ref = d - offset;
            for (let i = 0; i < matchLen; i++) dst[d++] = dst[ref++];
        }
        return dst.subarray(0, d);
    }

    function decodeLiminalPayload(arrayBuffer) {
        try {
            const raw = new Uint8Array(arrayBuffer);
            if (raw.length === 0) return null;
            const slice = raw[0] === 144 ? raw.subarray(1) : raw;
            const outer = window.msgpack.decode(slice);

            if (Array.isArray(outer) && outer[0] && outer[0].type === 98) {
                const chunks = [];
                let totalLen = 0;
                for (let i = 1; i < outer.length; i++) {
                    const dec = lz4Decompress(new Uint8Array(outer[i]));
                    chunks.push(dec);
                    totalLen += dec.length;
                }
                const merged = new Uint8Array(totalLen);
                let offset = 0;
                for (const c of chunks) {
                    merged.set(c, offset);
                    offset += c.length;
                }
                return window.msgpack.decode(merged);
            }
            return outer;
        } catch {
            return null;
        }
    }

    // ==========================================
    // 2. XHR INTERCEPTOR (AUTH & AUTO-CAPTURE)
    // ==========================================
    const origOpen = XMLHttpRequest.prototype.open;
    const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
    const origSend = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function(method, url) {
        this._smUrl = url;
        this._smHeaders = {};
        return origOpen.apply(this, arguments);
    };

    XMLHttpRequest.prototype.setRequestHeader = function(header, value) {
        if (this._smHeaders) this._smHeaders[header] = value;
        return origSetHeader.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function(body) {
        if (this._smUrl && this._smUrl.includes('/api/')) {
            if (this._smHeaders && (this._smHeaders['Authorization'] || this._smHeaders['authorization'])) {
                savedHeaders = { ...this._smHeaders };
                if (!activeMode) {
                    const cfg = loadConfig();
                    updateStatus(
                        cfg.partyId
                            ? `Token ready! Area ${cfg.area} -> Click 🌀 Smart.`
                            : 'Token ready! Start 1 manual Maze run once to save Party ID.'
                    );
                }
            }

            if (this._smUrl.includes('/api/maze/1/start') && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
                try {
                    const bytes = body instanceof ArrayBuffer
                        ? new Uint8Array(body)
                        : new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
                    const decoded = window.msgpack.decode(bytes);
                    if (Array.isArray(decoded) && decoded.length >= 2) {
                        saveConfig({ partyId: decoded[0], area: decoded[1] });
                        const areaInp = document.getElementById('sm-area');
                        if (areaInp) areaInp.value = decoded[1];
                        updateStatus(`Saved Party ID & Area: ${decoded[1]}`);
                    }
                } catch {}
            }
        }
        return origSend.apply(this, arguments);
    };

    // ==========================================
    // 3. API HELPER
    // ==========================================
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));
    const randomDelay = (min, max) => Math.floor(Math.random() * (max - min + 1) + min);

    async function sendApi(method, endpoint, payloadObj = null) {
        const reqHeaders = {
            ...savedHeaders,
            'X-Request-Id': crypto.randomUUID(),
            'Content-Type': 'application/vnd.msgpack'
        };
        const options = { method, headers: reqHeaders };
        if (method === 'POST' && payloadObj !== null && payloadObj !== undefined) {
            options.body = window.msgpack.encode(payloadObj);
        }
        const res = await fetch(`https://www.liminalprotocol.com${endpoint}`, options);
        const buf = await res.arrayBuffer();
        const sig = `${res.status}:${new Uint8Array(buf).length}:${new Uint8Array(buf).slice(0, 64).join(',')}`;
        const data = decodeLiminalPayload(buf);
        return { ok: res.ok, status: res.status, sig, data };
    }

    // ==========================================
    // 4. TEAM, RELIC, ROUTE, SHOP & HELPER LOGIC
    // ==========================================
    function analyzeTeam(mazeData) {
        const roster = Array.isArray(mazeData?.[8]) ? mazeData[8] : [];
        const deployed = roster.filter(c => c[3] !== null && c[3] !== undefined && Number(c[4]) > 0);
        const benched = roster.filter(c => (c[3] === null || c[3] === undefined) && Number(c[4]) > 0);

        // Remember initial 5-unit slot positions when full squad is alive
        if (deployed.length === 5) {
            initialSlots = deployed.map(c => c[3]).sort((a, b) => a - b);
        }

        const hpList = deployed.map(c => Number(c[4]) || 0);
        const minHp = hpList.length > 0 ? Math.min(...hpList) : 0;
        const avgHp = hpList.length > 0 ? (hpList.reduce((a, b) => a + b, 0) / hpList.length) : 0;
        const deadCount = Math.max(0, 5 - deployed.length);
        const ore = Number(mazeData?.[3]) || 0;
        const stepArr = Array.isArray(mazeData?.[11]) ? mazeData[11] : [0, 15];
        const ownedRelics = Array.isArray(mazeData?.[10]) ? mazeData[10] : [];

        return { roster, deployed, benched, minHp, avgHp, deadCount, ore, step: stepArr[0], maxStep: stepArr[1], ownedRelics };
    }

    function scoreRelic(opt, team) {
        // Format: [choiceIdx, name, relicIdStr, desc, rarity, category]
        const name = String(opt[1] || '');
        const idStr = String(opt[2] || '');
        const desc = String(opt[3] || '').replace(/<[^>]*>/g, '');
        const rarity = Number(opt[4]) || 1;
        const text = `${name} ${desc}`.toLowerCase();

        let score = rarity * 12;

        // Heavy penalty for Risky Battle-only relics (since bot avoids Risky Battles)
        if (/risky battle/i.test(text) || idStr === '2001' || idStr === '2003') {
            score -= 90;
        }

        // S-Tier: Skill Lv+, ATK, DMG, Override (battle-start AoE), X-tome (hit barrier)
        if (/skill lv|absolute force/i.test(text) || idStr === '1008') score += 80;
        if (/\+\d+%\s*atk|atk increases|increases.*atk|power force|resonance|double strike/i.test(text)) score += 58;
        if (/more dmg|dmg dealt|crit|explosion/i.test(text)) score += 52;
        if (/deals.*dmg.*all enemies|override/i.test(text) || idStr === '1019') score += 56;
        if (/dmg received\s*1\b|x-tome/i.test(text) || idStr === '1026') score += 54;

        // A-Tier: Enemy debuffs & SPD manipulation
        if (/enemies'?\s*atk decreases|worm crush/i.test(text)) score += 46;
        if (/enemy\s*sp lowers|exorcism/i.test(text)) score += 44;
        if (/spd increases|decreases.*enemies'?\s*spd|boost gear|fast code|phase shift/i.test(text)) score += 38;

        // Sustain / HP / Mitigation (boosted dynamically when team HP is low)
        const lowHpBonus = team.minHp < 75 ? 28 : 0;
        if (/restored by 50%.*boss|nova recovery/i.test(text)) score += 46 + lowHpBonus;
        if (/recover.*hp at battle start|vital core/i.test(text)) score += 42 + lowHpBonus;
        if (/revival|anticipation|restores.*50% hp/i.test(text)) score += 44 + lowHpBonus;
        if (/max hp/i.test(text)) {
            const pctMatch = desc.match(/(\d+)%/);
            score += 26 + (pctMatch ? parseInt(pctMatch[1], 10) : 10);
        }
        if (/-\d+%\s*dmg|lowering dmg taken|dmg cut|hull shield|downforce/i.test(text)) score += 36;
        if (/restores.*hp.*shop|increases hlg|neo regen/i.test(text)) score += 20 + Math.floor(lowHpBonus * 0.7);
        if (/immune to.*atk reduction|removes.*debuffs/i.test(text)) score += 24;
        if (/physical dmg.*enemies|reflect/i.test(text)) score += 28;

        // Low priority: shop-expiring Ore bonus & Rest-only passives
        if (/loses its effects.*shop|tatsumiya core/i.test(text)) score += 16;
        if (/during rest|when you rest/i.test(text)) score += (team.minHp < 65 ? 18 : 6);

        // Penalize non-stackable utility duplicates
        const alreadyOwned = team.ownedRelics.some(r => String(r[1]) === idStr);
        if (alreadyOwned && /immune|removes|risky battle|during rest|shop/i.test(text)) {
            score -= 45;
        }

        return { choiceIdx: opt[0], name, score, rarity };
    }

    function pickBestRelic(options, team) {
        const scored = options.map(opt => scoreRelic(opt, team)).sort((a, b) => b.score - a.score);
        return scored[0];
    }

    function scoreRoute(opt, team, hpThreshold) {
        // Format: [choiceIdx, nodeTypeId, nodeTypeStr, desc, ?, oreReward, nextNodesPreview, ?]
        const choiceIdx = opt[0];
        const typeStr = String(opt[2] || '').toLowerCase();
        const oreReward = Number(opt[5]) || 0;
        const nextNodes = Array.isArray(opt[6]) ? opt[6] : [];

        const needHeal = team.minHp < hpThreshold || team.avgHp < (hpThreshold + 10);
        const needHelper = team.deadCount > 0;

        let score = 0;

        if (typeStr === 'elite_battle') {
            score -= 1000; // Avoid Risky Battle whenever possible
        } else if (typeStr === 'rest') {
            score += needHeal ? 320 : 25;
        } else if (typeStr === 'helper') {
            score += needHelper ? 350 : 35;
        } else if (typeStr === 'battle') {
            score += 120 + Math.min(oreReward * 0.25, 30);
        } else if (typeStr === 'event') {
            score += 80; // Events can trigger ambush battles; normal battles are safer
        } else if (typeStr === 'boss_battle') {
            score += 100;
        } else {
            score += 90;
        }

        // 1-step lookahead to avoid dead-ends forcing a Risky Battle
        if (nextNodes.length > 0) {
            const nextTypes = nextNodes.map(n => String(n[2] || '').toLowerCase());
            const allNextRisky = nextTypes.every(t => t === 'elite_battle');
            const hasSafeNext = nextTypes.some(t => t !== 'elite_battle');

            if (allNextRisky) score -= 500;
            else if (hasSafeNext) score += 20;

            if (needHelper && nextTypes.includes('helper')) score += 90;
            if (needHeal && nextTypes.includes('rest')) score += 80;
        }

        return { choiceIdx, typeStr, score };
    }

    function pickBestRoute(options, team, hpThreshold) {
        const scored = options.map(opt => scoreRoute(opt, team, hpThreshold)).sort((a, b) => b.score - a.score);
        return scored[0];
    }

    function pickBestEventOption(title, options) {
        // Avoid "Spare" on Begging Pilot to prevent ambush battle
        if (/begging pilot/i.test(String(title || ''))) {
            const reportOpt = options.find(o => /report/i.test(String(o[1] || '')));
            if (reportOpt) return reportOpt;
        }
        const safeOpt = options.find(o => /rest|heal|recover|accept|take|open/i.test(String(o[1] || '')));
        return safeOpt || options[0];
    }

    function pickBestHelper(candidates, team) {
        // Format: [choiceIdx, charMasterId, ownerName, level, power, rarity, skills]
        const activeMasterIds = new Set(team.deployed.map(c => c[2]));
        const scored = candidates.map(c => {
            const choiceIdx = c[0];
            const masterId = c[1];
            const level = Number(c[3]) || 0;
            const power = Number(c[4]) || 0;
            const rarity = Number(c[5]) || 0;
            const isDup = activeMasterIds.has(masterId);
            // Prioritize highest Power while avoiding duplicate characters already deployed
            const score = power + (rarity * 1000) + (level * 50) - (isDup ? 200000 : 0);
            return { choiceIdx, power, level, rarity, score };
        }).sort((a, b) => b.score - a.score);
        return scored[0];
    }

    function buildSmartFormation(team) {
        const slots = [null, null, null, null, null, null];
        const usedIds = new Set();

        // 1. Keep all surviving units in their original positions
        for (const c of team.deployed) {
            const pos = c[3];
            if (pos >= 0 && pos < 6 && slots[pos] === null) {
                slots[pos] = c[0];
                usedIds.add(c[0]);
            }
        }

        // 2. If any unit was KO'd (< 5 active), fill empty slots from bench/Helpers
        let activeCount = slots.filter(x => x !== null).length;
        if (activeCount < 5 && team.benched.length > 0) {
            const subs = [...team.benched]
                .filter(c => !usedIds.has(c[0]))
                .sort((a, b) => (b[9] - a[9]) || (b[6] - a[6]) || (b[4] - a[4]) || (b[0] - a[0]));

            const preferredOrder = [...new Set([...initialSlots, 0, 1, 2, 3, 5, 4])];
            for (const pos of preferredOrder) {
                if (activeCount >= 5 || subs.length === 0) break;
                if (slots[pos] === null) {
                    const sub = subs.shift();
                    slots[pos] = sub[0];
                    usedIds.add(sub[0]);
                    activeCount++;
                }
            }
        }

        return slots;
    }

    function findLifeCoreInShop(shopItems, ore) {
        // Format: [choiceIdx, name, relicIdStr, desc, rarity, basePrice, discountPriceOrNull, isSoldOut, category]
        for (const item of shopItems) {
            if (Boolean(item[7])) continue; // Sold out
            const idStr = String(item[2] || '');
            const name = String(item[1] || '');
            const desc = String(item[3] || '');
            const isFullHeal = idStr === '4002' || /life core/i.test(name) || /fully heals hp/i.test(desc);
            if (isFullHeal) {
                const price = (item[6] !== null && item[6] !== undefined) ? Number(item[6]) : Number(item[5]);
                if (ore >= price) {
                    return { choiceIdx: item[0], name, price };
                }
            }
        }
        return null;
    }

    // ==========================================
    // 5. TUNE-UP CART CALCULATOR & LIST RENDERER
    // ==========================================
    function buildSmartTuneupCart(mazeData) {
        if (!Array.isArray(mazeData) || mazeData[2]?.[0] !== 6) return null;

        let ore = Number(mazeData[3]) || 0;
        const startOre = ore;
        const items = mazeData[2][1]?.[0] || [];
        const limitsArr = mazeData[2][1]?.[1] || [];

        const dailyLimits = new Map();
        for (const g of limitsArr) dailyLimits.set(g[0], g[2]);

        const cartMap = new Map();
        const addCart = (id, cost) => {
            ore -= cost;
            cartMap.set(id, (cartMap.get(id) || 0) + 1);
        };

        // Priority 1: Daily limited items (type 3) while quota > 0 & Ore is sufficient
        const dailyItems = items.filter(it => it[0] === 3).map(it => it[1]);
        let boughtDaily = true;
        while (boughtDaily && ore > 0) {
            boughtDaily = false;
            for (const d of dailyItems) {
                const [id, , price, , groupId] = d;
                const rem = dailyLimits.get(groupId) || 0;
                if (rem > 0 && ore >= price) {
                    addCart(id, price);
                    dailyLimits.set(groupId, rem - 1);
                    boughtDaily = true;
                }
            }
        }

        // Priority 2: Type Gear (0) -> Mining (1) -> Artifacts (2)
        const allUpgrades = items
            .filter(it => it[0] === 0 || it[0] === 1 || it[0] === 2)
            .map(it => {
                const raw = it[1];
                const costs = Array.isArray(raw[5]) ? [...raw[5]] : [];
                return {
                    type: it[0],
                    id: raw[0],
                    lv: typeof raw[2] === 'number' ? raw[2] : 0,
                    cap: typeof raw[3] === 'number' ? raw[3] : 0,
                    bought: 0,
                    costs
                };
            });

        let upgradeBought = 0;
        let boughtAny = true;
        while (boughtAny && ore > 0) {
            boughtAny = false;
            for (const item of allUpgrades) {
                while (item.costs.length > 0 && ore >= item.costs[0]) {
                    addCart(item.id, item.costs.shift());
                    item.bought++;
                    upgradeBought++;
                    boughtAny = true;
                }
            }
        }

        const remainingUpgrades = allUpgrades.filter(it => it.costs.length > 0).length;
        const cart = Array.from(cartMap.entries());

        return { cart, startOre, spentOre: startOre - ore, remOre: ore, allUpgrades, upgradeBought, remainingUpgrades };
    }

    function renderTuneupList(plan, afterCheckout = false) {
        const box = document.getElementById('sm-tuneup-list');
        if (!box || !plan || !Array.isArray(plan.allUpgrades)) return;

        const groupNames = { 0: '⚙️ Type Gear', 1: '⛏️ Mining', 2: '🔮 Artifacts' };
        let html = `<div style="color:#ffd54f; margin-bottom:4px; font-weight:bold;">Ore: ${afterCheckout ? plan.remOre : plan.startOre} ${afterCheckout ? `(Spent ${plan.spentOre})` : ''}</div>`;

        for (const type of [0, 1, 2]) {
            const list = plan.allUpgrades.filter(it => it.type === type);
            if (list.length === 0) continue;

            html += `<div style="color:#80deea; font-weight:bold; margin-top:4px; border-bottom:1px solid #333;">${groupNames[type]}</div>`;
            for (const it of list) {
                const displayLv = afterCheckout ? (it.lv + it.bought) : it.lv;
                const isMax = it.costs.length === 0;
                const nextCost = isMax ? '<span style="color:#69f0ae;">MAX</span>' : `<span style="color:#aaa;">Next: ${it.costs[0]}</span>`;
                const delta = (afterCheckout && it.bought > 0) ? ` <span style="color:#69f0ae;">(+${it.bought})</span>` : '';
                html += `<div style="display:flex; justify-content:space-between; padding:1px 0; font-size:11px;">
                    <span>#${it.id} &nbsp; <b>Lv.${displayLv}/${it.cap}</b>${delta}</span>
                    <span>${nextCost}</span>
                </div>`;
            }
        }

        box.innerHTML = html;
    }

    // ==========================================
    // 6. SMART MAZE ENGINE (STATE MACHINE)
    // ==========================================
    async function runSmartMaze(stopAtTuneup = false) {
        const modeKey = stopAtTuneup ? 'maze_stop' : 'maze_full';
        const areaInput = document.getElementById('sm-area');
        const hpInput = document.getElementById('sm-hp');
        const repeatInput = document.getElementById('sm-repeat');
        const autoStopMax = document.getElementById('sm-until-max')?.checked;

        const targetArea = Math.max(1, parseInt(areaInput?.value, 10) || loadConfig().area);
        const hpThreshold = Math.min(99, Math.max(10, parseInt(hpInput?.value, 10) || 70));
        saveConfig({ area: targetArea, hpThreshold });

        const totalRepeats = stopAtTuneup ? 1 : (autoStopMax ? Infinity : Math.max(1, parseInt(repeatInput?.value, 10) || 1));
        const MAX_COMMANDS = 120;
        let completedRuns = 0;
        let stopReason = '';

        for (let run = 1; run <= totalRepeats; run++) {
            if (activeMode !== modeKey) break;

            const runLabel = totalRepeats === Infinity ? `Run #${run}` : `Run ${run}/${totalRepeats}`;
            const cfg = loadConfig();
            let cmdCount = 0;
            let stuckCount = 0;
            let lastSig = '';
            let currentData = null;

            updateStatus(`[${runLabel}] Syncing Maze state...`);
            try {
                const check = await sendApi('POST', '/api/maze/1', null);
                currentData = check.data;
                if (!currentData || currentData[0] === null || currentData[2]?.[0] === 1) {
                    if (!cfg.partyId) {
                        stopReason = '⚠️ No Party ID saved! Start 1 manual Maze run first to auto-capture your squad.';
                        break;
                    }
                    updateStatus(`[${runLabel}] Starting Area ${targetArea}...`);
                    const startRes = await sendApi('POST', '/api/maze/1/start', [cfg.partyId, targetArea]);
                    if (!startRes.ok) {
                        stopReason = `❌ Failed to start Area ${targetArea} (HTTP ${startRes.status}). Start 1 manual run to refresh Party ID.`;
                        break;
                    }
                    currentData = startRes.data;
                    await sleep(randomDelay(900, 1400));
                }
            } catch {
                stopReason = '❌ Network error while starting Maze.';
                break;
            }

            while (activeMode === modeKey && currentData && cmdCount < MAX_COMMANDS) {
                const subState = currentData[2]?.[0];
                const payload = currentData[2]?.[1];
                const team = analyzeTeam(currentData);

                updateTeamHUD(team);

                // Reached Tune-up shop (subState === 6) or returned to idle menu (subState === 1)
                if (subState === 6 || subState === 1 || currentData[0] === null) break;

                let cmdPayload = null;
                let actionDesc = '';

                if (subState === 3) {
                    cmdPayload = [[1, []]];
                    actionDesc = 'Battle cleared -> Next';
                } else if (subState === 5) {
                    cmdPayload = [[1, []]];
                    actionDesc = 'Run summary -> Tune-up';
                } else if (subState === 10) {
                    cmdPayload = [[1, []]];
                    actionDesc = 'Event/Rest done -> Next';
                } else if (subState === 4) {
                    // Pick best free Relic
                    const opts = Array.isArray(payload?.[0]) ? payload[0] : [];
                    if (opts.length > 0) {
                        const best = pickBestRelic(opts, team);
                        cmdPayload = [[0, [best.choiceIdx]]];
                        actionDesc = `Relic: ${best.name} (Score ${best.score})`;
                    } else {
                        cmdPayload = [[1, []]];
                        actionDesc = 'Skip Relic';
                    }
                } else if (subState === 2) {
                    // Smart Route Selection (Anti-Risky, Rest on low HP, Helper on KO)
                    const opts = Array.isArray(payload?.[0]) ? payload[0] : [];
                    if (opts.length > 0) {
                        const best = pickBestRoute(opts, team, hpThreshold);
                        cmdPayload = [[0, [best.choiceIdx]]];
                        actionDesc = `Route: ${best.typeStr.toUpperCase()} (Opt #${best.choiceIdx})`;
                    }
                } else if (subState === 9) {
                    // Event / Rest Choice
                    const title = payload?.[0] || 'Event';
                    const opts = Array.isArray(payload?.[4]) ? payload[4] : [];
                    if (opts.length > 0) {
                        const chosen = pickBestEventOption(title, opts);
                        cmdPayload = [[0, [chosen[0]]]];
                        actionDesc = `${title}: ${chosen[1]}`;
                    } else {
                        cmdPayload = [[1, []]];
                        actionDesc = `${title}: Continue`;
                    }
                } else if (subState === 8) {
                    // Mid-run Shop: ONLY buy Life Core (100% HP heal) when MinHP < threshold
                    const shopItems = Array.isArray(payload?.[0]) ? payload[0] : [];
                    const needHeal = team.minHp < hpThreshold;
                    const lifeCore = needHeal ? findLifeCoreInShop(shopItems, team.ore) : null;

                    if (lifeCore) {
                        cmdPayload = [[0, [lifeCore.choiceIdx]]];
                        actionDesc = `Shop: Buy ${lifeCore.name} (-${lifeCore.price} Ore, MinHP ${Math.round(team.minHp)}%)`;
                    } else {
                        cmdPayload = [[1, []]];
                        actionDesc = needHeal
                            ? 'Shop: Skip (No Life Core / Low Ore)'
                            : `Shop: Skip (HP safe ${Math.round(team.minHp)}%)`;
                    }
                } else if (subState === 11) {
                    // Helper Pool Selection
                    const pools = Array.isArray(payload?.[0]) ? payload[0] : [];
                    const valid = pools.find(p => p[3] === true) || pools[0];
                    if (valid) {
                        cmdPayload = [[0, [valid[0]]]];
                        actionDesc = `Helper Pool #${valid[0]}`;
                    }
                } else if (subState === 12) {
                    // Pick Strongest Helper Candidate
                    const candidates = Array.isArray(payload?.[0]) ? payload[0] : [];
                    if (candidates.length > 0) {
                        const best = pickBestHelper(candidates, team);
                        cmdPayload = [[0, [best.choiceIdx]]];
                        actionDesc = `Recruit Helper #${best.choiceIdx} (PWR ${best.power.toLocaleString()})`;
                    }
                } else if (subState === 13) {
                    // Auto-Formation (Only swap in Helpers to replace KO'd units)
                    const formation = buildSmartFormation(team);
                    cmdPayload = [[8, formation]];
                    actionDesc = team.deadCount > 0
                        ? `Formation: Filled ${team.deadCount} KO slot(s) -> [${formation.map(x => x ?? '-').join(',')}]`
                        : 'Formation: Keeping main squad (5/5 alive)';
                } else {
                    cmdPayload = [[1, []]];
                    actionDesc = `State #${subState} -> Continue`;
                }

                if (!cmdPayload) break;

                updateStatus(`[${runLabel} | ${team.step}/${team.maxStep}] ${actionDesc}`);
                try {
                    const res = await sendApi('POST', '/api/maze/1/command', cmdPayload);
                    cmdCount++;

                    if (res.ok && res.data) {
                        currentData = res.data;
                        if (res.sig === lastSig) {
                            stuckCount++;
                            if (stuckCount >= 3) {
                                const sync = await sendApi('POST', '/api/maze/1', null);
                                if (sync.ok && sync.data) currentData = sync.data;
                                if (stuckCount >= 5) {
                                    stopReason = `⚠️ Stopped: State #${subState} did not advance.`;
                                    break;
                                }
                            }
                        } else {
                            lastSig = res.sig;
                            stuckCount = 0;
                        }
                    } else {
                        stuckCount++;
                        if (stuckCount >= 3) {
                            stopReason = `⚠️ Command error HTTP ${res.status} at state #${subState}.`;
                            break;
                        }
                        const sync = await sendApi('POST', '/api/maze/1', null);
                        if (sync.ok && sync.data) currentData = sync.data;
                    }
                } catch {
                    stopReason = '❌ Network error during Maze run.';
                    break;
                }

                await sleep(randomDelay(850, 1400));
            }

            if (activeMode !== modeKey || stopReason) break;

            // Handle Tune-up Screen (subState === 6)
            if (currentData && currentData[2]?.[0] === 6) {
                const plan = buildSmartTuneupCart(currentData);
                renderTuneupList(plan, false);

                if (stopAtTuneup) {
                    updateStatus(`🛑 Stopped at Tune-up! Ore: ${plan?.startOre ?? 0}. Check list below.`);
                    break;
                } else if (plan) {
                    updateStatus(`[${runLabel}] Tune-up: Buying ${plan.cart.length} item(s) (${plan.spentOre}/${plan.startOre} Ore)...`);
                    await sleep(randomDelay(800, 1300));
                    const resCheckout = await sendApi('POST', '/api/maze/1/command', [[5, [plan.cart]]]);
                    if (resCheckout.ok) {
                        completedRuns++;
                        renderTuneupList(plan, true);
                        updateStatus(`[${runLabel}] Done! Spent ${plan.spentOre} Ore (Left: ${plan.remOre}).`);
                    }

                    // Auto-stop only when infinite loop (∞) is checked
                    if (autoStopMax) {
                        if (plan.remainingUpgrades === 0) {
                            stopReason = `✅ Stopped (${completedRuns}x): All Tune-ups for Area ${targetArea} are MAX!`;
                            break;
                        }
                        if (plan.upgradeBought === 0) {
                            stopReason = `✅ Stopped (${completedRuns}x): Not enough Ore for further upgrades.`;
                            break;
                        }
                    }
                }
            }

            if (run < totalRepeats && activeMode === modeKey) {
                await sleep(randomDelay(1800, 2800));
            }
        }

        if (activeMode === 'maze_full' || stopReason) {
            updateStatus(stopReason || `✅ Completed ${completedRuns}x Smart Maze run(s).`);
        }

        activeMode = null;
        refreshButtonsUI();
    }

    // ==========================================
    // 7. CONTROL PANEL UI (TOP-RIGHT)
    // ==========================================
    function updateStatus(text) {
        const el = document.getElementById('sm-status');
        if (el) el.innerText = text;
    }

    function updateTeamHUD(team) {
        const el = document.getElementById('sm-hud');
        if (!el || !team) return;
        const hpColor = team.minHp < 50 ? '#ff5252' : (team.minHp < 75 ? '#ffd54f' : '#69f0ae');
        const aliveColor = team.deadCount > 0 ? '#ff5252' : '#69f0ae';
        el.innerHTML = `Step: <b>${team.step}/${team.maxStep}</b> | Ore: <b style="color:#ffd54f;">${team.ore}</b> | Team: <b style="color:${aliveColor};">${team.deployed.length}/5</b> | MinHP: <b style="color:${hpColor};">${Math.round(team.minHp)}%</b>`;
    }

    function refreshButtonsUI() {
        const btnFull = document.getElementById('sm-full');
        const btnStop = document.getElementById('sm-stop');
        if (btnFull) {
            btnFull.innerText = activeMode === 'maze_full' ? '⏹ Stop' : '🌀 Smart';
            btnFull.style.backgroundColor = activeMode === 'maze_full' ? '#c62828' : '#7b1fa2';
            btnFull.disabled = activeMode && activeMode !== 'maze_full';
        }
        if (btnStop) {
            btnStop.innerText = activeMode === 'maze_stop' ? '⏹ Stop' : '🛑 TuneUp';
            btnStop.style.backgroundColor = activeMode === 'maze_stop' ? '#c62828' : '#00838f';
            btnStop.disabled = activeMode && activeMode !== 'maze_stop';
        }
    }

    const initPanel = () => {
        if (document.getElementById('sm-panel')) return;
        const cfg = loadConfig();

        const panel = document.createElement('div');
        panel.id = 'sm-panel';
        Object.assign(panel.style, {
            position: 'fixed', top: '10px', right: '10px', zIndex: '999999',
            padding: '7px 9px', backgroundColor: 'rgba(18, 14, 26, 0.94)',
            color: '#fff', border: '1px solid #ba68c8', borderRadius: '6px',
            fontFamily: 'sans-serif', fontSize: '12px', display: 'flex',
            flexDirection: 'column', gap: '5px', minWidth: '330px', maxWidth: '380px'
        });

        panel.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:5px;">
                <span style="font-weight:bold; color:#e1bee7; font-size:12px;">🧠 Smart Maze v7.0</span>
                <div style="display:flex; align-items:center; gap:4px;">
                    <button id="sm-list-toggle" title="Show/Hide Tune-up Levels" style="background:#37474f; color:#fff; border:1px solid #607d8b; border-radius:4px; padding:2px 6px; cursor:pointer; font-size:11px;">📋</button>
                    <button id="sm-min-toggle" title="Minimize Panel" style="background:#37474f; color:#fff; border:1px solid #607d8b; border-radius:4px; padding:2px 6px; cursor:pointer; font-size:11px;">${cfg.minimized ? '➕' : '➖'}</button>
                </div>
            </div>
            <div id="sm-body" style="display:${cfg.minimized ? 'none' : 'flex'}; flex-direction:column; gap:5px;">
                <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
                    <label style="font-size:11px; color:#ccc;">Area:
                        <input id="sm-area" type="number" value="${cfg.area}" min="10" max="999" step="10" style="width:44px; background:#222; color:#80deea; border:1px solid #555; border-radius:4px; padding:2px 3px; font-size:11px; text-align:center; font-weight:bold;">
                    </label>
                    <label title="Min HP% threshold to trigger Rest or buy Life Core" style="font-size:11px; color:#ccc;">Heal&lt;
                        <input id="sm-hp" type="number" value="${cfg.hpThreshold}" min="10" max="99" style="width:36px; background:#222; color:#69f0ae; border:1px solid #555; border-radius:4px; padding:2px 3px; font-size:11px; text-align:center; font-weight:bold;">%
                    </label>
                    <label style="font-size:11px; color:#ccc;">Runs:
                        <input id="sm-repeat" type="number" value="1" min="1" max="99" style="width:34px; background:#222; color:#ffd54f; border:1px solid #555; border-radius:4px; padding:2px 3px; font-size:11px; text-align:center; font-weight:bold;">
                    </label>
                    <label title="Loop until all non-daily Tune-up upgrades are MAX" style="display:flex; align-items:center; gap:2px; font-size:11px; color:#ffd54f; cursor:pointer;">
                        <input id="sm-until-max" type="checkbox" style="margin:0; cursor:pointer;">∞
                    </label>
                </div>
                <div style="display:flex; gap:5px;">
                    <button id="sm-full" style="flex:1; background:#7b1fa2; color:#fff; border:none; border-radius:4px; padding:5px 8px; cursor:pointer; font-weight:bold;">🌀 Smart</button>
                    <button id="sm-stop" style="flex:1; background:#00838f; color:#fff; border:none; border-radius:4px; padding:5px 8px; cursor:pointer; font-weight:bold;">🛑 TuneUp</button>
                </div>
                <div id="sm-hud" style="color:#ccc; font-size:11px; background:rgba(255,255,255,0.06); padding:3px 6px; border-radius:4px;">
                    Step: <b>-</b> | Ore: <b>0</b> | Team: <b>-/5</b> | MinHP: <b>-%</b>
                </div>
                <div id="sm-status" style="color:#e1bee7; font-size:11px;">Waiting for game login...</div>
                <div id="sm-tuneup-list" style="display:none; max-height:175px; overflow-y:auto; background:rgba(0,0,0,0.55); border:1px solid #333; border-radius:4px; padding:6px; font-size:11px; color:#ddd;">
                    <span style="color:#888;">Tune-up levels will appear automatically on the Tune-up screen.</span>
                </div>
            </div>
        `;

        document.body.appendChild(panel);

        document.getElementById('sm-min-toggle').onclick = () => {
            const body = document.getElementById('sm-body');
            const btn = document.getElementById('sm-min-toggle');
            const isHidden = body.style.display === 'none';
            body.style.display = isHidden ? 'flex' : 'none';
            btn.innerText = isHidden ? '➖' : '➕';
            saveConfig({ minimized: !isHidden });
        };

        document.getElementById('sm-list-toggle').onclick = () => {
            const box = document.getElementById('sm-tuneup-list');
            if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
        };

        document.getElementById('sm-until-max').onchange = (e) => {
            const inp = document.getElementById('sm-repeat');
            if (inp) inp.disabled = e.target.checked;
        };

        document.getElementById('sm-full').onclick = () => {
            if (activeMode === 'maze_full') {
                activeMode = null;
                updateStatus('Smart Maze stopped.');
                refreshButtonsUI();
                return;
            }
            if (!savedHeaders) return updateStatus('Wait until you reach the Home screen!');
            activeMode = 'maze_full';
            refreshButtonsUI();
            runSmartMaze(false);
        };

        document.getElementById('sm-stop').onclick = () => {
            if (activeMode === 'maze_stop') {
                activeMode = null;
                updateStatus('Smart Maze (Stop at TuneUp) stopped.');
                refreshButtonsUI();
                return;
            }
            if (!savedHeaders) return updateStatus('Wait until you reach the Home screen!');
            activeMode = 'maze_stop';
            refreshButtonsUI();
            runSmartMaze(true);
        };
    };

    const panelTimer = setInterval(() => {
        if (document.body) {
            initPanel();
            if (document.getElementById('sm-panel')) clearInterval(panelTimer);
        }
    }, 500);
})();
