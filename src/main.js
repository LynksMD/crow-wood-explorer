import * as THREE from 'three';
import config from '../location.config.json';
import { Projection, headingToYaw } from './core/geo.js';
import { Input } from './core/Input.js';
import { World } from './world/World.js';
import { TextureLibrary } from './world/textures.js';
import { Atmosphere } from './world/Atmosphere.js';
import { Graphics } from './core/Graphics.js';
import { Player } from './player/Player.js';
import { FollowCamera } from './player/FollowCamera.js';
import { CharacterLibrary } from './characters/CharacterLibrary.js';
import { Npc } from './characters/Npc.js';
import { Hud } from './ui/Hud.js';
import { Minimap } from './ui/Minimap.js';
import { PerfOverlay } from './ui/PerfOverlay.js';
import { Football } from './game/Football.js';
import { Online, Profile } from './net/Online.js';
import { normaliseCode } from '../shared/protocol.js';
import './style.css';

const hud = new Hud({ config });
let online = null;

async function loadMapData() {
  hud.setLoading('Downloading map data', 0.02);
  const res = await fetch(`${import.meta.env.BASE_URL}data/map.osm.json`);
  if (!res.ok) throw new Error('Map data not found. Run "npm run fetch-map" first.');
  return res.json();
}

async function main() {
  const graphics = new Graphics(document.getElementById('app'));
  const renderer = graphics.renderer;
  const scene = new THREE.Scene();
  scene.matrixAutoUpdate = false; // the scene root never moves; children update themselves
  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.25, 4000);
  const atmosphere = new Atmosphere(scene, renderer);

  const projection = new Projection(config.center.lat, config.center.lon);
  const [osm, textures] = await Promise.all([
    loadMapData(),
    new TextureLibrary(renderer).load((p) => hud.setLoading('Loading surface textures', 0.02 + p * 0.18)),
  ]);
  const world = await new World({
    config, projection, osm, textures,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    onProgress: (t, p) => hud.setLoading(t, 0.2 + p * 0.65),
  }).build();
  scene.add(world.group);
  if (world.gates) scene.add(world.gates.group);

  hud.setLoading('Getting characters ready', 0.9);
  const library = await CharacterLibrary.load();
  const characterCache = new Map();
  const getCharacter = async (id) => {
    if (!characterCache.has(id)) characterCache.set(id, await library.create(id));
    return characterCache.get(id);
  };
  const CHAR_KEY = 'explorer.character';
  let savedChar = null;
  try { savedChar = localStorage.getItem(CHAR_KEY); } catch { /* private mode */ }
  let playerCharId = library.playable.some((d) => d.id === savedChar) ? savedChar : library.playerId;
  const player = new Player({ world, character: await getCharacter(playerCharId) });
  scene.add(player.object);
  const spawn = config.spawn ? projection.toLocal(config.spawn.lat, config.spawn.lon) : { x: 0, z: 0 };
  player.teleport(spawn.x, spawn.z, headingToYaw(config.spawn?.heading || 0));

  const npcs = [];
  for (const def of library.npcs) {
    // NPCs get their own instance (a character can't be in two places at once)
    const character = await library.create(def.character);
    const npc = new Npc({ def, character, world, projection });
    scene.add(npc.object);
    npcs.push(npc);
  }

  const input = new Input(renderer.domElement);
  // touch screens: on-screen buttons press the same keys
  if (window.matchMedia?.('(pointer: coarse)').matches) document.body.classList.add('touch');
  for (const btn of document.querySelectorAll('#touch-actions button')) {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); input.press(btn.dataset.key); });
  }
  const touchBtn = (id, label) => {
    const el = document.getElementById(id);
    el.hidden = !label;
    if (label && el.textContent !== label) el.textContent = label;
  };
  const follow = new FollowCamera(camera, world);
  follow.reset(player);
  const minimap = new Minimap({
    world,
    onTravel: (x, z) => {
      player.teleport(x, z);
      online?.travelled();
      hud.toast('Travelled!');
    },
  });

  hud.setCharacterName(library.get(playerCharId).name, library.playable.length > 1);
  const switchCharacter = async () => {
    const list = library.playable;
    if (list.length < 2) return;
    const i = list.findIndex((d) => d.id === playerCharId);
    playerCharId = list[(i + 1) % list.length].id;
    player.setCharacter(await getCharacter(playerCharId));
    online?.characterChanged();
    hud.setCharacterName(library.get(playerCharId).name, true);
    try { localStorage.setItem(CHAR_KEY, playerCharId); } catch { /* ignore */ }
  };
  document.getElementById('char-switch').addEventListener('click', switchCharacter);

  // Drag a photo onto the page to preview it on your character (not saved).
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    await player.character.setPhoto(URL.createObjectURL(file));
    hud.toast('Photo preview applied. To keep it, see "Adding your characters" in the README.', 5000);
  });

  const placeLabels = world.features.labels.map((l, i) => ({
    id: `place-${i}`,
    text: l.name,
    kind: 'place',
    position: new THREE.Vector3(l.x, l.kind === 'building' ? 9 : l.kind === 'pin' ? 10 : 4, l.z),
    maxDist: l.kind === 'building' ? 70 : l.kind === 'pin' ? 250 : 140,
  }));
  const npcLabels = npcs.map((n, i) => ({ id: `npc-${i}`, text: n.name, kind: 'npc', position: new THREE.Vector3(), maxDist: 30, npc: n }));

  // Post-processing + quality presets (G cycles High / Medium / Low)
  hud.setLoading('Compiling shaders', 0.95);
  graphics.init(scene, camera);
  graphics.onChange((q, level) => {
    atmosphere.setShadowQuality(q.shadow, q.shadowRange);
    world.setQuality(q);
    hud.setQuality?.(q.label, level);
  });
  const perf = new PerfOverlay(graphics);
  const cycleQuality = () => hud.toast(`Graphics quality: ${graphics.cycle()}`);
  document.getElementById('btn-quality')?.addEventListener('click', cycleQuality);
  world.update(0, player.position);
  atmosphere.update(0, player.position, camera);
  follow.reset(player);

  // The football in the cage + Once Bounce against Lano (the friend NPC)
  const lano = npcs.find((n) => n.def.character === 'friend') || npcs[0] || null;
  const football = new Football({ world, scene, player, hud, opponent: lano, follow });
  document.getElementById('ob-start').addEventListener('click', (e) => { e.currentTarget.blur(); input.press('KeyF'); });

  // Saved progress + online lobbies (up to 4 players)
  const profile = new Profile();
  football.onResult = (won) => { profile.add('onceBounceGames'); if (won) profile.add('onceBounceWins'); };
  online = new Online({ scene, world, player, library, hud, football, profile, getCharacterId: () => playerCharId });
  // compile every shader + upload all geometry/textures now, not on first sight of each area
  await graphics.warmUp();

  // --- main menu: Free Roam (Story Mode is "coming soon")
  let started = false;
  const setMenu = (open) => {
    hud.showMenu(open, started);
    input.enabled = !open;
    input.pressed.clear(); // the key that closed the menu mustn't also act in the game
    player.frozen = open;
  };
  const startFreeRoam = () => {
    if (!started) {
      started = true;
      hud.toast(`Welcome to ${config.name}! WASD / arrows to walk, drag to look around, H for all controls.`, 5000);
    }
    setMenu(false);
  };
  document.getElementById('btn-freeroam').addEventListener('click', startFreeRoam);

  // Online: create a lobby or join one with a code / invite link (?room=CROW-XXXXX)
  const $ = (id) => document.getElementById(id);
  const onlineStatus = (text, bad = false) => { $('online-status').textContent = text || ''; $('online-status').classList.toggle('bad', bad); };
  const showOnlinePanel = (open) => {
    $('menu').classList.toggle('online-open', open);
    if (!open) return;
    $('online-name').value ||= online.savedName;
    const inLobby = online.active;
    $('online-forms').hidden = inLobby;
    $('online-in').hidden = !inLobby;
    if (inLobby) $('online-in-code').textContent = online.code;
    onlineStatus('');
    (inLobby ? $('btn-online-resume') : $('online-name').value ? $('btn-create') : $('online-name')).focus();
  };
  const nameOrComplain = () => {
    const name = $('online-name').value.trim();
    if (!name) { onlineStatus('Pick a name first, so your friends know who you are.', true); $('online-name').focus(); return null; }
    return name;
  };
  online.onStatus = (state, why) => {
    if (state === 'online' && hud.menuOpen && $('menu').classList.contains('online-open')) { showOnlinePanel(false); startFreeRoam(); }
    if (state === 'connecting') onlineStatus('Connecting…');
    if (state === 'closed' && hud.menuOpen) onlineStatus(why || 'Disconnected.', true);
  };
  $('btn-online').addEventListener('click', () => showOnlinePanel(true));
  $('btn-online-back').addEventListener('click', () => showOnlinePanel(false));
  $('btn-online-resume').addEventListener('click', () => { showOnlinePanel(false); startFreeRoam(); });
  $('btn-online-leave').addEventListener('click', () => { online.leave(); showOnlinePanel(true); });
  $('btn-create').addEventListener('click', () => {
    const name = nameOrComplain();
    if (name) online.create(name);
  });
  const joinFromForm = () => {
    const name = nameOrComplain();
    if (!name) return;
    const res = online.join($('online-code').value, name);
    if (res.error) onlineStatus(res.error, true);
  };
  $('btn-join').addEventListener('click', joinFromForm);
  $('online-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinFromForm(); });
  $('online-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') ($('online-code').value ? joinFromForm() : online.create($('online-name').value.trim() || 'Player')); });
  const invited = normaliseCode(new URLSearchParams(location.search).get('room'));

  // Chat (online): T to type, Enter to send
  const chat = $('chat');
  const chatInput = $('chat-input');
  const openChat = () => { chat.hidden = false; chatInput.value = ''; chatInput.focus(); input.enabled = false; };
  const closeChat = () => { chat.hidden = true; chatInput.blur(); input.enabled = !hud.menuOpen; };
  chatInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { online.say(chatInput.value); hud.say('You', chatInput.value); closeChat(); }
    if (e.key === 'Escape') closeChat();
  });
  document.getElementById('btn-menu').addEventListener('click', () => setMenu(true));
  window.addEventListener('keydown', (e) => {
    if (!hud.menuOpen || document.getElementById('btn-freeroam').disabled) return;
    if (e.target instanceof HTMLInputElement) return;
    if ($('menu').classList.contains('online-open')) { if (e.code === 'Escape') showOnlinePanel(false); return; }
    if (e.code === 'Enter' || (e.code === 'Escape' && started)) { e.preventDefault(); startFreeRoam(); }
  });

  hud.setLoading('Ready', 1);
  setMenu(true);
  hud.menuReady();
  $('btn-online').disabled = false;
  if (invited) {
    showOnlinePanel(true);
    $('online-code').value = invited;
    onlineStatus(`You've been invited to lobby ${invited}. Enter your name and press Join.`);
    if (online.savedName) $('btn-join').focus();
  }

  // Expose for tinkering in the browser console.
  window.game = { scene, camera, renderer, graphics, atmosphere, world, player, input, npcs, library, projection, config, follow, perf, football, online, profile, startFreeRoam, openMenu: () => setMenu(true) };

  const timer = new THREE.Timer();
  timer.connect(document); // pauses cleanly when the tab is hidden
  let whereTimer = 0;
  renderer.setAnimationLoop(() => {
    timer.update();
    const realDt = timer.getDelta();
    const dt = Math.min(realDt, 0.05);
    perf.update(realDt);

    if (input.wasPressed('KeyM')) minimap.toggle();
    if (input.wasPressed('KeyH')) hud.toggleHelp();
    if (input.wasPressed('KeyC') && !football.inMatch) switchCharacter();
    if (input.wasPressed('KeyP')) hud.copyPosition();
    if (input.wasPressed('KeyG')) cycleQuality();
    if (input.wasPressed('Backquote')) perf.toggle();
    if (input.wasPressed('Escape')) {
      // close whatever is open; with nothing open, stop the game or go to the menu
      const panels = minimap.open || document.getElementById('help').classList.contains('open');
      minimap.toggle(false); hud.toggleHelp(false);
      if (!panels) {
        if (football.inMatch) football.endMatch();
        else setMenu(true);
      }
    }
    if (input.wasPressed('KeyT') && online.active) openChat();
    if (input.wasPressed('KeyB')) {
      if (online.active) hud.toast('Once Bounce against Lano is single-player for now. In a lobby the ball is shared, so have a kickabout.', 4500);
      else if (football.inMatch) { football.endMatch(); hud.toast('You left Once Bounce. The ball is yours to kick about.'); }
      else if (football.nearCage(player.position, 6) || football.canReach(player.position)) football.startMatch();
      else hud.toast('Once Bounce is played in the football cage (the fenced court by the playground).', 4000);
    }
    if (input.wasPressed('KeyR')) {
      if (football.inMatch) football.resetMatch();
      else { football.resetBall(); hud.toast('The ball is back in the middle of the cage.'); }
    }

    player.update(dt, input, follow.yaw, camera);
    follow.update(dt, player, input);

    // The ball: F kicks it when you're next to it (otherwise F talks to someone nearby).
    // In Once Bounce, F is a keepy-uppy and Space a return; nothing else reacts to them.
    const fPressed = input.wasPressed('KeyF') || input.wasPressed('Enter');
    const inMatch = football.inMatch;
    const ballInReach = !inMatch && football.canReach(player.position);
    let prompt = football.update(dt, {
      kickPressed: fPressed && ballInReach, fPressed, spacePressed: input.wasPressed('Space'), move: input.move, yaw: follow.yaw,
    });

    // NPCs + talking
    let nearest = null, nearestD = 2.6;
    for (const npc of npcs) {
      npc.update(dt, camera, player);
      const d = npc.object.position.distanceTo(player.position);
      if (!npc.controlled && d < nearestD && npc.def.lines?.length) { nearest = npc; nearestD = d; }
    }
    // working gates (the playground's self-closing gate)
    const gate = !ballInReach && !inMatch ? world.gates?.near(player.position) : null;
    if (gate) {
      const open = world.gates.isOpen(gate);
      prompt = open ? 'F close the gate' : 'F open the gate';
      if (fPressed) world.gates.toggle(gate);
    } else if (nearest && !ballInReach && !inMatch) {
      prompt = `Press F to talk to ${nearest.name}`;
      if (fPressed) hud.say(nearest.name, nearest.nextLine());
    }
    world.gates?.update(dt, [player.position, ...npcs.map((n) => n.object.position), ...online.positions()]);
    // right up against a low fence: say whether you can climb it (unless the ball's at your feet)
    if (!ballInReach && !inMatch && player.vaultHint === 'ok') prompt = 'Space: climb over the fence';
    else if (!ballInReach && !inMatch && !prompt && player.vaultHint === 'blocked') prompt = 'No room to land on the other side';
    hud.setPrompt(hud.menuOpen ? '' : prompt);
    if (document.body.classList.contains('touch')) {
      if (inMatch) {
        const ph = football.phase, mine = football.m.turn === 0;
        touchBtn('touch-f', ph === 'intro' ? 'Start' : ph === 'over' ? 'Rematch' : ph === 'serve' ? (mine ? 'Drop' : '') : mine ? 'Tap' : '');
        touchBtn('touch-jump', mine && (ph === 'juggle' || ph === 'flight') ? 'Return' : '');
        touchBtn('touch-b', 'Leave');
        touchBtn('touch-r', 'Restart');
      } else {
        touchBtn('touch-jump', player.vaultHint === 'ok' ? 'Climb' : 'Jump');
        touchBtn('touch-f', ballInReach ? 'Kick' : gate ? (world.gates.isOpen(gate) ? 'Close' : 'Open') : nearest ? 'Talk' : '');
        const cageNear = football.nearCage(player.position, 6) || football.canReach(player.position);
        touchBtn('touch-b', online.active ? '' : cageNear ? 'Once Bounce' : '');
        touchBtn('touch-r', '');
      }
    }

    // World animation (wind, signals), tree detail + grass around the player, sun/shadows
    world.update(dt, player.position);
    atmosphere.update(dt, player.position, camera);

    const ll = projection.toLatLon(player.position.x, player.position.z);
    hud.updatePosition(ll, player.facing);
    whereTimer -= dt;
    if (whereTimer <= 0) {
      whereTimer = 0.4;
      hud.updateWhere(world.describe(player.position.x, player.position.z));
    }
    minimap.update(player.position.x, player.position.z, player.facing, follow.yaw);
    online.update(dt, camera);
    for (const l of npcLabels) l.position.copy(l.npc.object.position).setY(l.npc.character.def.height + 0.5);
    hud.updateLabels([...placeLabels, ...npcLabels, ...online.labels()], camera, player.position);

    graphics.render(dt);
    const msg = graphics.trackPerformance(dt);
    if (msg) hud.toast(msg, 5000);
    input.endFrame();
  });
}

main().catch((err) => {
  console.error(err);
  hud.showError(err.message || String(err));
});
