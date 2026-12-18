import * as THREE from 'three';
import config from '../location.config.json';
import { Projection, headingToYaw } from './core/geo.js';
import { Input } from './core/Input.js';
import { World } from './world/World.js';
import { TextureLibrary } from './world/textures.js';
import { Atmosphere } from './world/Atmosphere.js';
import { Graphics } from './core/Graphics.js';
import { startRefreshProbe } from './core/refreshRate.js';
import { Player } from './player/Player.js';
import { FollowCamera } from './player/FollowCamera.js';
import { CharacterLibrary } from './characters/CharacterLibrary.js';
import { loadCharacterModel } from './characters/model.js';
import { models } from './world/models.js';
import { Npc } from './characters/Npc.js';
import { Hud } from './ui/Hud.js';
import { Menu } from './ui/Menu.js';
import { Minimap } from './ui/Minimap.js';
import { Onboarding } from './ui/Onboarding.js';
import { PerfOverlay } from './ui/PerfOverlay.js';
import { Football } from './game/Football.js';
import { Vehicles } from './game/Vehicles.js';
import { ShepVan } from './game/shepVan/ShepVan.js';
import { Jobs } from './game/jobs/Jobs.js';
import { Bikes } from './game/bikes/Bikes.js';
import { Owners } from './game/bikes/Owners.js';
import { loadSurron } from './game/bikes/surron.js';
import { PlayKit } from './game/playground/PlayKit.js';
import { PERSON_SHOVES } from './world/collision.js';
import { Life } from './game/life/Life.js';
import { Interiors } from './game/interiors/Interiors.js';
import { Money } from './game/money.js';
import { ChallengeBoard } from './game/ChallengeBoard.js';
import { feel } from './game/feel.js';
import { Weather } from './world/weather.js';
import { Soundscape } from './audio/Soundscape.js';
import { mountSoundSettings } from './ui/SoundSettings.js';
import { Online, Profile } from './net/Online.js';
import { Account } from './account/Account.js';
import { getSaveStore } from './account/SaveStore.js';
import { LobbyGames } from './game/lobby/LobbyGames.js';
import { DayNight } from './game/DayNight.js';
import { Pavilion } from './game/story/Pavilion.js';
import { Pcsos } from './game/story/Pcso.js';
import { Wanted } from './game/wanted/Wanted.js';
import { Story } from './game/story/Story.js';
import { STORY_ON } from './game/story/enabled.js';
import { HideSeek } from './game/hide/HideSeek.js';
import { Grapple } from './game/grapple/Grapple.js';
import { Brawl } from './game/Brawl.js';
import { John } from './game/John.js';
import { normaliseCode, isAdminAccount } from '../shared/protocol.js';
import './style.css';

const hud = new Hud({ config });
let online = null;
let vehicles = null;
let shepVan = null; // Shep's van and tent (src/game/shepVan): only about while you're Shep
let play = null; // the parks' play equipment, benches and the skateboard (src/game/playground)
let life = null; // pedestrians, dog walkers, traffic and crows near the player (src/game/life)
let interiors = null; // shops, the chippy and the pub you can walk into (src/game/interiors)
let lobbyGames = null; // games for everyone in an online lobby (src/game/lobby)
let pavilion = null; // the pavilion roof you can climb onto (src/game/story)
let pcsos = null; // whoever sees you up there, and the PCSOs they ring
let hideSeek = null; // hide and seek with Lano in free roam (src/game/hide)
let wasPeckish = false; // so the "peckish" toast shows once each time hunger comes on (Hunger stat)
let john = null; // 20p John, after your change (src/game/John.js)

async function loadMapData() {
  hud.setLoading('Downloading map data', 0.02);
  const res = await fetch(`${import.meta.env.BASE_URL}data/map.osm.json`);
  if (!res.ok) throw new Error('Map data not found. Run "npm run fetch-map" first.');
  return res.json();
}

// Start every download at page load, side by side, instead of one after another as each loading
// step reaches it: the map, the park models and the characters (their .glb files) all at once.
const mapReady = loadMapData();
startRefreshProbe(); // the display's refresh rate (60, 120 Hz…), timed while the downloads run
models.load();
const libraryReady = CharacterLibrary.load().then((lib) => {
  for (const d of lib.defs) if (d.model) loadCharacterModel(d.model).catch(() => {}); // (Character.create reports failures)
  return lib;
});

async function main() {
  const graphics = new Graphics(document.getElementById('app'));
  const renderer = graphics.renderer;
  const scene = new THREE.Scene();
  scene.matrixAutoUpdate = false; // the scene root never moves; children update themselves
  const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.25, 4000);
  const atmosphere = new Atmosphere(scene, renderer);

  const projection = new Projection(config.center.lat, config.center.lon);
  // The surface textures (7 MB) keep downloading while the world is built from the map: their
  // texture objects exist already, and the images only have to be in before the first render.
  const surronLoaded = loadSurron(); // (the detailed Sur-Ron: src/game/bikes/surron.js; waited for before the bikes are built)
  const textures = new TextureLibrary(renderer);
  let texturesDone = 0;
  const texturesReady = textures.load((p) => { texturesDone = p; });

  // The menu works straight away (it only needs characters.json): pick a mode and a character
  // while the park is built behind it. "Play" pressed early starts the moment it's ready.
  const library = await libraryReady;
  // Your progress (src/account/SaveStore.js) and your account, if you have one (src/account/Account.js):
  // play starts as a guest straight away, and the account's save is merged in when the server answers.
  const saveStore = getSaveStore();
  // (VITE_FAKE_ACCOUNT=1: a dev-only stand-in with no server, for tools/perf/accounttest.mjs; never in a normal build)
  const account = import.meta.env.VITE_FAKE_ACCOUNT
    ? new (await import('./account/Account.fake.js')).FakeAccount()
    : new Account({ store: saveStore });
  account.init()?.catch?.(() => {});
  window.__crow = Object.assign(window.__crow || {}, { account, saveStore });
  let accountUser = account.user?.id ?? null;
  account.addEventListener('change', () => {
    if ((account.user?.id ?? null) === accountUser) return;
    accountUser = account.user?.id ?? null;
    online?.rejoin(); // (in a lobby: connect again as who you are now)
  });
  const savedChar = saveStore.get('character');
  let playerCharId = library.playable.some((d) => d.id === savedChar) ? savedChar : library.playerId;
  const menu = new Menu({ library, getCharacterId: () => playerCharId, account });
  let pendingPick = null; // a pick made before the park was ready
  menu.onPick = (pick) => { pendingPick = pick; menu.setWaiting(true); };
  menu.setBuilding(true);
  menu.open('modes');
  await menu.ready();
  const invited = normaliseCode(new URLSearchParams(location.search).get('room'));
  if (invited) {
    // an invite link: pick a character, then the lobby form is filled in
    menu.showCharacters('online', `You've been invited to lobby ${invited}. Pick who you'll play as, then join.`);
    document.getElementById('online-code').value = invited;
    document.getElementById('online-status').textContent = `You've been invited to lobby ${invited}. Press Join.`;
  }

  // Post-processing first (G cycles High / Medium / Low), so each part of the world has its
  // shaders compiled in the background, on the GPU, as soon as it's built rather than all at the end.
  graphics.init(scene, camera);
  const osm = await mapReady;
  const world = await new World({
    config, projection, osm, textures,
    anisotropy: Math.min(8, renderer.capabilities.getMaxAnisotropy()),
    onProgress: (t, p) => hud.setLoading(t, 0.03 + p * 0.82),
    onBuilt: (objects) => graphics.precompile(objects),
  }).build();
  scene.add(world.group);
  if (world.gates) scene.add(world.gates.group);

  hud.setLoading('Getting characters ready', 0.9);
  const characterCache = new Map();
  const getCharacter = async (id) => {
    if (!characterCache.has(id)) characterCache.set(id, await library.create(id));
    return characterCache.get(id);
  };
  const player = new Player({ world, character: await getCharacter(playerCharId) });
  scene.add(player.object);
  // your health (src/game/health.js): the heart bar by your name, a red flash when you're hurt
  player.health.onChange = (hp, max, delta) => hud.setHealth(hp, max, delta < 0);
  hud.setHealth(player.health.hp, player.health.max);
  const spawn = config.spawn ? projection.toLocal(config.spawn.lat, config.spawn.lon) : { x: 0, z: 0 };
  player.teleport(spawn.x, spawn.z, headingToYaw(config.spawn?.heading || 0));

  // NPCs get their own instance (a character can't be in two places at once)
  const npcCharacters = await Promise.all(library.npcs.map((def) => library.create(def.character)));
  const npcs = library.npcs.map((def, i) => {
    const npc = new Npc({ def, character: npcCharacters[i], world, projection });
    scene.add(npc.object);
    return npc;
  });

  const input = new Input(renderer.domElement);
  // touch screens: on-screen buttons press the same keys
  if (window.matchMedia?.('(pointer: coarse)').matches) document.body.classList.add('touch');
  for (const btn of document.querySelectorAll('#touch-actions button')) {
    btn.addEventListener('pointerdown', (e) => { e.preventDefault(); input.press(btn.dataset.key); if (input.enabled) input.keys.add(btn.dataset.key); });
    // (held down, it's held: the car's handbrake, a wheelie)
    for (const up of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(up, () => input.keys.delete(btn.dataset.key));
  }
  const touchBtn = (id, label) => {
    const el = document.getElementById(id);
    el.hidden = !label;
    if (label && el.textContent !== label) el.textContent = label;
  };
  const follow = new FollowCamera(camera, world);
  follow.reset(player);
  let travelled = null; // (set once there are jobs)
  const minimap = new Minimap({
    world,
    onTravel: (x, z) => {
      if (lobbyGames?.blocksTravel) { hud.toast('No map travel during a lobby game. Sit it out first (B).'); return; }
      if (pcsos?.wanted) { hud.toast('No map travel with the PCSOs after you. Lose them first!'); return; }
      pavilion?.reset(); // down off the roof first
      if (hideSeek?.on) { hud.toast('No map travel during hide and seek. K stops it.'); return; }
      interiors?.leaveNow(); // out of the shop first
      play?.leave(); // off the swing first
      if (!vehicles?.travel(x, z)) player.teleport(x, z); // driving: the car comes too
      online?.travelled();
      travelled?.();
      hud.toast('Travelled!');
    },
  });

  // the character's name; gold only when signed in to the admin account (shared/protocol.js ADMIN_ACCOUNTS), not for
  // whoever picks Patrick, the admin character
  const showCharacterName = () => hud.setCharacterName(library.get(playerCharId).name, isAdminAccount(account.user?.username));
  showCharacterName();
  account.addEventListener('change', showCharacterName);
  /** Play as another character: its look and its stats (see characters/stats.js). */
  const useCharacter = async (id) => {
    if (id === playerCharId || !library.get(id)) return;
    playerCharId = id;
    player.setCharacter(await getCharacter(id));
    shepVan?.setCharacter(id); // (playing as Shep: his van turns up nearby)
    online?.characterChanged();
    showCharacterName();
    saveStore.set('character', id);
  };
  // signed in or out: play as the character that save had
  const savedCharacter = () => {
    const id = saveStore.get('character');
    if (id && id !== playerCharId && library.get(id) && library.playable.some((d) => d.id === id)) useCharacter(id);
  };
  saveStore.addEventListener('replace', savedCharacter);
  savedCharacter(); // (the account may have answered while the park was being built)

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
    position: new THREE.Vector3(l.x, world.heightAt(l.x, l.z) + (l.kind === 'building' ? 9 : l.kind === 'pin' ? 10 : 4), l.z),
    maxDist: l.kind === 'building' ? 70 : l.kind === 'pin' ? 250 : 140,
  }));
  const npcLabels = npcs.map((n, i) => ({ id: `npc-${i}`, text: n.name, kind: 'npc', position: new THREE.Vector3(), maxDist: 30, npc: n }));

  if (texturesDone < 1) {
    hud.setLoading('Loading surface textures', 0.9);
    await texturesReady; // (nothing has been drawn yet; the warm-up below uploads them)
  }

  hud.setLoading('Compiling shaders', 0.95);
  graphics.onChange((q, level) => {
    atmosphere.setShadowQuality(q.shadow, q.shadowRange);
    world.setQuality(q);
    hud.setQuality?.(q.label, level);
    life?.setQuality(q);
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
  const money = new Money(profile, document.getElementById('money')); // (START_POUNDS in src/game/money.js)
  football.onResult = (won) => { profile.add('onceBounceGames'); if (won) profile.add('onceBounceWins'); };
  online = new Online({ scene, world, player, library, hud, football, profile, getCharacterId: () => playerCharId });
  // Parked cars and vans you can break into and drive (src/game/Vehicles.js)
  vehicles = new Vehicles({ world, scene, player, hud, follow, renderer });
  vehicles.online = online;
  online.vehicles = vehicles;
  shepVan = new ShepVan({ vehicles, world, scene, player, hud });
  shepVan.setCharacter(playerCharId);
  await surronLoaded;
  const bikes = new Bikes({ vehicles, world, config, projection }); // (src/game/bikes: where they are is in location.config.json)
  football.extraBodies = () => vehicles.ballBodies();
  // Swings, see-saw, roundabout, springers, slide, climbing frames, benches, the skateboard; Lano joins in with L
  play = new PlayKit({ world, scene, player, hud, profile, football, lano, vehicles });
  online.playKit = play;
  play.online = online; // (other players on swings, benches, skateboards and in hiding spots: PlayKit.afterNet)
  // Games for everyone in a lobby, started by the host from the lobby box: Once Bounce player v
  // player, tag in The Bongs, a car race, cage football (src/game/lobby; refereed by server/games.js)
  lobbyGames = new LobbyGames({ online, world, scene, player, hud, football, vehicles, play, profile });
  online.games = lobbyGames;
  // a lobby game (a race's crashes, tag, cage football) has its own rules: nothing hurts you in one
  player.health.immune = () => lobbyGames.playing;
  // Hide and seek with Lano (K near him): dens, log piles and bushes in The Bongs and Crowy (src/game/hide)
  hideSeek = new HideSeek({ world, player, hud, lano, play, football, profile });
  // The first five minutes: control hints as they become useful, places on the map, Lano's intro + list
  const onboarding = new Onboarding({
    world, projection, config, player, follow, input, hud, minimap, football, play, lano,
    isOnline: () => online.active, isTouch: () => document.body.classList.contains('touch'),
  });
  // Goals: daily/weekly challenges from your records, hidden crows, cosmetics, friends' records (J)
  const board = new ChallengeBoard({ hud, profile, world, scene, player, online, minimap });
  play.onRecord = (key, value) => board.note(key, value);
  vehicles.onDrift = (pts) => board.note('drift', pts);
  const onResult = football.onResult;
  football.onResult = (won) => { onResult?.(won); board.note('onceBounceGame'); if (won) { board.note('onceBounceWin'); menu.accountUi?.nudge('win'); } };
  board.onStars = () => menu.accountUi?.nudge('stars'); // (a guest's first stars: suggest saving them, once)
  document.getElementById('btn-guide-replay')?.addEventListener('click', (e) => { e.currentTarget.blur(); hud.toggleHelp(false); onboarding.replay(); });
  const weather = new Weather({ scene, world, graphics, hud, input }); // showers, wet roads, puddles (src/world/weather.js)
  // Shops, takeaways and pubs you can walk into: F at the door (src/game/interiors)
  interiors = new Interiors({ world, scene, player, follow, hud, atmosphere, graphics });
  await interiors.loadStaff();
  interiors.play = play;
  interiors.money = money;
  interiors.online = online;
  // Jobs that pay: the paper round, from Raj's counter (src/game/jobs)
  const jobs = new Jobs({ world, scene, player, hud, money, minimap, vehicles, bikes });
  jobs.onReport = (msg) => online.job(msg); // (online, the lobby only counts the wages it saw earned: server/jobs.js)
  interiors.jobs = jobs;
  travelled = () => jobs.active?.cheated();
  online.interiors = interiors;
  // Ambient life: people on the pavements, dog walkers in the park, traffic, crows (src/game/life)
  // a character can be shoved about unless a match or a ride is placing them exactly
  const canShove = (n) => !n.pose && !(n.controlled && football.inMatch);
  life = new Life({ world, scene, player, vehicles, follow, camera, online, npcs, canShove });
  vehicles.ambient = life; // F by a traffic car: pull the driver out (Vehicles.startJack)
  life.setQuality(graphics.q);
  // Kicking (X) and punching (V) on foot: the characters, the people on the pavements, the ball, and
  // other players online (src/game/Brawl.js). A character in a game or on a ride can't be hit, except
  // Lano out with you (floor him and he goes home once he's back up).
  const brawl = new Brawl({
    player, world, npcs, life, football, online, hud, lano,
    canHit: (n) => n.object.visible && !n.down && !n.pose && (!n.controlled || (n === lano && play.buddy.following && !football.inMatch)),
    onUp: (n) => { if (n === lano && play.buddy.following) play.toggleBuddy(); },
  });
  online.brawl = brawl;
  // Grappling (Y): grab someone, then take them down into a pin or throw them (src/game/grapple)
  const grapple = new Grapple({ player, life, brawl, hud });
  // Nobody leaves a Sur-Ron on its own: its owner's sat on it, and takes it off him or hit him and
  // the knife comes out (src/game/bikes/Owners.js)
  const owners = new Owners({ vehicles, bikes, world, scene, player, camera, brawl, hud });
  await owners.load();
  // The pavilion (the "Crowy building"): up the drainpipe round the back and onto the roof, if
  // nobody sees you; anyone who does rings the PCSOs, and they come for you (src/game/story)
  pavilion = new Pavilion({ world, scene, config, projection, player, hud });
  // (Story Mode and the climb aren't on the playtest site yet: src/game/story/enabled.js)
  if (pavilion.group) pavilion.group.visible = STORY_ON;
  document.getElementById('help-climb')?.toggleAttribute('hidden', !STORY_ON);
  pcsos = new Pcsos({ world, scene, player, hud, camera, life, pavilion, minimap });
  await pcsos.load();
  // Enough trouble and the PCSOs come for you, in Free Roam too (src/game/wanted/settings.js has every number)
  const wanted = new Wanted({ world, player, hud, vehicles, life, pcsos, money });
  // Story Mode's missions (only run in Story Mode): Lano's ball on that roof
  const story = new Story({ world, scene, player, hud, camera, minimap, lano, pavilion, pcsos, follow });
  await story.load();
  // Day and night: the clock runs (an hour every 10 minutes); at dark the park keeper locks the gates and
  // searches with a torch till morning. Z waits till dark / till morning (src/game/DayNight.js)
  const night = new DayNight({ scene, world, config, projection, player, camera, follow, hud, life, npcs, play, football, online, interiors, vehicles, atmosphere, profile, hideSeek, brawl });
  await night.init();
  online.dayNight = night; // (the park clock, everyone's; the keeper from the host's game)
  onboarding.night = night; // (Lano's at home at night: the first-visit guide waits for morning)
  night.lobbyGames = lobbyGames; // (the keeper leaves anyone in a lobby game alone till it's over)
  document.getElementById('btn-night')?.addEventListener('click', (e) => { e.currentTarget.blur(); night.wait(); });
  // 20p John wanders the park in every mode, asking for change; online, everyone has their own
  // say no to him and it's the knife; too slow to fight him off and you come round at the start
  const respawn = () => {
    player.teleport(spawn.x, spawn.z, headingToYaw(config.spawn?.heading || 0));
    follow.reset(player);
    online.travelled?.(); // (a lobby's server puts you back if you just appear somewhere)
    player.health.revive(); // (you come round patched up)
  };
  // Out of health (src/game/health.js): the screen goes dark and you come round at the start.
  // (Knocked out by the park keeper, the showdown does it: outside the park gates.)
  const KO_SAYS = {
    crash: 'You crashed hard and blacked out…',
    fall: 'You landed badly and blacked out…',
    bin: 'Flattened by a wheelie bin…',
    punch: 'Knocked out cold…',
    kick: 'Knocked out cold…',
    knife: 'Stabbed over a Sur-Ron… you black out.',
  };
  const koFade = (on) => {
    let el = document.getElementById('ko-fade'); // (the showdown's knock-out uses it too)
    if (!el) { el = document.createElement('div'); el.id = 'ko-fade'; document.body.appendChild(el); }
    el.classList.toggle('on', on);
  };
  let knockedOut = false;
  const knockOut = (by) => {
    if (knockedOut || night.showdown?.active) return;
    knockedOut = true;
    hud.toast(KO_SAYS[by] || 'You were knocked out…', 2200);
    feel.fire({ trauma: 0.5, stop: 0, fov: 0 });
    player.frozen = true;
    const held = vehicles.hold;
    vehicles.hold = true; // (in a car: it brakes to a stop)
    setTimeout(() => koFade(true), 350);
    setTimeout(() => {
      vehicles.hold = held;
      vehicles.exit(true);
      play.leave();
      interiors.leaveNow({ tell: false });
      pavilion.reset();
      if (hideSeek.active) hideSeek.stop();
      respawn();
      player.frozen = menu.isOpen;
      knockedOut = false;
      hud.toast('You come round back at the start, patched up.', 4000);
      setTimeout(() => koFade(false), 250);
    }, 1700);
  };
  player.health.onDown = knockOut;
  john = new John({ world, scene, player, follow, camera, pcsos, money, hud, respawn });
  await john.load();
  // compile every shader + upload all geometry/textures now, not on first sight of each area
  await graphics.warmUp();

  // --- menus: pick a mode (Free Roam / Story Mode / Online), then a character (src/ui/Menu.js;
  // made at the start of main(), so it works while the park is built)
  // Sound: ambience by zone, footsteps, other players' cars, menu music + clicks; N mutes (src/audio)
  const sound = new Soundscape({ world, player, camera, weather, online, npcs, vehicles, interiors, menu, hud, input });
  mountSoundSettings();
  let started = false;
  let mode = 'freeroam'; // what you're playing now: 'freeroam' | 'story' | 'online'
  const setMenu = (open, step = 'modes', opts) => {
    if (open) menu.open(step, opts); else menu.close();
    follow.setAttract(open && !started); // slow cinematic turn behind the title menu
    input.enabled = !open;
    input.pressed.clear(); // the key that closed the menu mustn't also act in the game
    player.frozen = open;
  };
  const startPlaying = (m = mode) => {
    mode = m;
    started = true;
    menu.setPlaying(true, { mode, lobby: online.code });
    setMenu(false);
    // Story Mode has its own goals (the mission panel) instead of Lano's list
    onboarding.suspended = mode === 'story';
    night.holdDay(mode === 'story'); // (Story Mode's missions are in the daytime)
    if (mode === 'story') { jobs.quit(); if (hideSeek.active) hideSeek.stop(); story.start(); } // (Lano's needed for the mission)
    else { story.stop(); onboarding.start(); } // (the first time: welcome, face Lano, first hint)
  };
  const startFreeRoam = () => startPlaying('freeroam'); // (perf tools call this to skip the menus)
  const openCharacterPicker = () => {
    if (football.inMatch) { hud.toast('Finish or leave Once Bounce (B) before changing character.'); return; }
    setMenu(true, 'characters', { mode: 'switch' });
  };
  document.getElementById('char-switch').addEventListener('click', (e) => { e.currentTarget.blur(); openCharacterPicker(); });
  menu.onResume = () => { if (started) startPlaying(); };
  if (menu.accountUi) menu.accountUi.onOpenMenu = (step) => setMenu(true, step); // (the "save your progress" nudge)
  const handlePick = async ({ mode: m, characterId }) => {
    await useCharacter(characterId);
    if (m === 'online') return showOnlinePanel(true); // the lobby form (or, already in one: back / leave)
    if ((m === 'freeroam' || m === 'story') && online.active) { online.leave(); hud.toast('You left the lobby.'); }
    startPlaying(m === 'switch' ? mode : m);
  };
  menu.onPick = handlePick;

  // Online: create a lobby or join one with a code / invite link (?room=CROW-XXXXX)
  const $ = (id) => document.getElementById(id);
  const onlineStatus = (text, bad = false) => { $('online-status').textContent = text || ''; $('online-status').classList.toggle('bad', bad); };
  const showOnlinePanel = (open) => {
    if (!open) return menu.show(online.active ? 'modes' : 'characters');
    menu.show('online');
    // what you'll be called: your username, or "Guest 1", "Guest 2"… (the lobby server decides)
    $('online-as').textContent = account.user
      ? `You'll show as ${account.user.username}.`
      : "You'll show as Guest 1, 2, 3… Make an account to play under your own name.";
    const inLobby = online.active;
    $('online-forms').hidden = inLobby;
    $('online-in').hidden = !inLobby;
    if (inLobby) $('online-in-code').textContent = online.code;
    onlineStatus('');
    (inLobby ? $('btn-online-resume') : $('online-code').value ? $('btn-join') : $('btn-create')).focus();
  };
  online.onStatus = (state, why) => {
    if (state === 'online' && hideSeek.active) hideSeek.stop(); // (in a lobby, hide and seek is everyone's: the host starts it)
    if (state === 'online' && menu.isOpen && menu.step === 'online') startPlaying('online');
    if (state === 'connecting') onlineStatus('Connecting…');
    if (state === 'closed' && menu.isOpen) onlineStatus(why || 'Disconnected.', true);
    if (state === 'closed' && mode === 'online') { mode = 'freeroam'; menu.setPlaying(started, { mode }); }
    if (state === 'online') { story.stop(); pavilion.reset(); night.holdDay(false); } // (online: nobody else would see you climb)
  };
  // (the Online button itself goes through the character screen first: Menu.js)
  menu.onOnlineBack = () => showOnlinePanel(false);
  $('btn-online-back').addEventListener('click', () => showOnlinePanel(false));
  $('btn-online-resume').addEventListener('click', () => startPlaying('online'));
  $('btn-online-leave').addEventListener('click', () => { online.leave(); showOnlinePanel(true); });
  $('btn-create').addEventListener('click', () => online.create());
  const joinFromForm = () => {
    const res = online.join($('online-code').value);
    if (res.error) onlineStatus(res.error, true);
  };
  $('btn-join').addEventListener('click', joinFromForm);
  $('online-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') joinFromForm(); });

  // Chat (online): T to type, Enter to send
  const chat = $('chat');
  const chatInput = $('chat-input');
  const openChat = () => { chat.hidden = false; chatInput.value = ''; chatInput.focus(); input.enabled = false; };
  const closeChat = () => { chat.hidden = true; chatInput.blur(); input.enabled = !menu.isOpen; };
  chatInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { online.say(chatInput.value); hud.say('You', chatInput.value); closeChat(); }
    if (e.key === 'Escape') closeChat();
  });
  document.getElementById('btn-menu').addEventListener('click', (e) => { e.currentTarget.blur(); setMenu(true); });

  hud.setLoading('Ready', 1);
  // The menu has been open all along (on whatever screen you're on); now the park is behind it.
  follow.setAttract(!started);
  input.enabled = false;
  input.pressed.clear();
  player.frozen = true;
  menu.setBuilding(false);
  if (pendingPick) handlePick(pendingPick); // "Play" was pressed while it was building

  // Expose for tinkering in the browser console.
  /**
   * You on foot against the characters (src/characters/Npc.js): people weigh about the same, so
   * each gives half the way (one held by a wall, mid-match or on a ride gives none: you take it all).
   */
  function shovePeople() {
    const p = player.position, col = world.collision, MIN = 0.75;
    for (const npc of npcs) {
      const q = npc.object.position;
      const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz);
      if (d >= MIN || d < 1e-4 || !npc.object.visible || npc.down) continue; // (lying down: step over them)
      const ux = dx / d, uz = dz / d, half = (MIN - d) / 2;
      let moved = 0;
      // a match or a ride holds them where the game puts them; walking (even led by the buddy script) they give way
      if (canShove(npc)) {
        npc.collider.disabled = true;
        const r = col.resolve(q.x + ux * half, q.z + uz * half, 0.35, PERSON_SHOVES);
        npc.collider.disabled = false;
        moved = Math.max(0, (r.x - q.x) * ux + (r.z - q.z) * uz);
        q.x += ux * moved; q.z += uz * moved;
        npc.collider.x = q.x; npc.collider.z = q.z;
      }
      const rest = MIN - d - moved;
      const r = col.resolve(p.x - ux * rest, p.z - uz * rest, 0.4, PERSON_SHOVES);
      p.x = r.x; p.z = r.z;
    }
  }

  // The game's internals, for the dev server and the automated tests (tools/perf, CI smoke: puppeteer
  // sets navigator.webdriver). Not on the public site: pasted console scripts used it for god mode,
  // money and flying. This only raises the bar: anything the client holds can still be changed.
  if (import.meta.env.DEV || navigator.webdriver) window.game = { grapple, jobs, wanted, scene, camera, renderer, graphics, atmosphere, world, player, input, npcs, library, projection, config, follow, perf, football, online, lobbyGames, night, hideSeek, vehicles, shepVan, bikes, owners, play, interiors, life, pavilion, pcsos, story, john, profile, money, board, menu, onboarding, weather, sound, brawl, startFreeRoam, useCharacter, openMenu: () => setMenu(true) };

  const timer = new THREE.Timer();
  timer.connect(document); // pauses cleanly when the tab is hidden
  let whereTimer = 0;
  renderer.setAnimationLoop(() => {
    timer.update();
    const realDt = timer.getDelta();
    const raw = Math.min(realDt, 0.05);
    const dt = raw * john.timeScale; // (slow motion while 20p John's knife is out)
    perf.update(realDt);
    if (!menu.isOpen) john.grabKeys(input); // in his cutscene, 1/2/3 answer him and nothing else does
    if (!menu.isOpen) interiors.menu?.grabKeys(input); // looking at a shelf: 1–9 buy, F shuts it, nothing else hears them

    if (input.wasPressed('KeyM')) minimap.toggle();
    if (input.wasPressed('KeyH')) hud.toggleHelp();
    if (input.wasPressed('KeyJ')) board.toggle();
    const driving = vehicles.active; // in a car (or breaking into one)
    if (input.wasPressed('KeyC') && !driving) openCharacterPicker();
    if (input.wasPressed('KeyP')) hud.copyPosition();
    if (input.wasPressed('KeyG')) cycleQuality();
    if (input.wasPressed('Backquote')) perf.toggle();
    if (input.wasPressed('Escape')) {
      // close whatever is open; with nothing open, stop the game or go to the menu
      const panels = minimap.open || document.getElementById('help').classList.contains('open') || board.open;
      minimap.toggle(false); hud.toggleHelp(false); board.toggle(false);
      if (!panels) {
        if (football.inMatch && !football.link) football.endMatch(); // (online Once Bounce: B sits out)
        else if (hideSeek.active) hideSeek.stop();
        else setMenu(true);
      }
    }
    if (input.wasPressed('KeyT') && online.active) openChat();
    if (input.wasPressed('KeyZ')) night.wait(); // wait till dark / till morning (Zzz)
    if (input.wasPressed('KeyL') && !driving && !interiors.inside) {
      if (hideSeek.active) hud.toast(`${lano?.name || 'Lano'} is playing hide and seek with you. K stops it.`);
      else if (night.active) hud.toast(`${lano?.name || 'Lano'}'s gone home for the night.`);
      else play.toggleBuddy(); // Lano: come and play / go home
    }
    if (input.wasPressed('KeyK')) {
      // hide and seek: with Lano in free roam; in a lobby the host starts it for everyone
      if (online.active) hud.toast(lobbyGames.isHost ? 'In a lobby, hide and seek is for everyone: start it from the lobby box (top left).' : 'In a lobby, the host starts hide and seek for everyone from the lobby box.', 4500);
      else if (driving || vehicles.active) hud.toast(vehicles.driving?.bike ? 'Get off the bike first.' : 'Get out of the car first.');
      else if (interiors.inside) hud.toast('Hide and seek is outside, in The Bongs and Crowy.');
      else if (mode === 'story' && !hideSeek.active) hud.toast('Hide and seek is in Free Roam. Lano needs his ball back first!');
      else if (pavilion.busy || pcsos.wanted) hud.toast(pavilion.busy ? 'Get down off the pavilion first.' : 'Not with the PCSOs after you!');
      else if (night.active && !hideSeek.active) hud.toast(`${lano?.name || 'Lano'}'s gone home for the night. Hide from the park keeper instead!`);
      else hideSeek.toggle();
    }
    if (input.wasPressed('KeyB') && !driving && hideSeek.active) hud.toast('You\'re playing hide and seek. K stops it.');
    else if (input.wasPressed('KeyB') && !driving) {
      if (night.active && !football.inMatch) hud.toast('The cage is locked for the night.');
      else if (online.active && lobbyGames.playing) lobbyGames.quit(); // sit out the lobby game
      else if (online.active) hud.toast(lobbyGames.isHost ? 'In a lobby, Once Bounce is player v player: start it from the lobby box (top left).' : 'In a lobby, Once Bounce is player v player: the lobby host starts it from the lobby box.', 4500);
      else if (football.inMatch) { football.endMatch(); hud.toast('You left Once Bounce. The ball is yours to kick about.'); }
      else if (football.nearCage(player.position, 6) || football.canReach(player.position)) { play.leave(); football.startMatch(); }
      else hud.toast('Once Bounce is played in the football cage (the fenced court by the playground).', 4000);
    }
    if (input.wasPressed('KeyR') && !driving) {
      if (football.inMatch && football.link) hud.toast('Online, the server keeps the score. Play on!');
      else if (football.inMatch) football.resetMatch();
      else { football.resetBall(); hud.toast('The ball is back in the middle of the cage.'); }
    }

    const fPressed = input.wasPressed('KeyF') || input.wasPressed('Enter');
    // cars first: while you're driving, the player rides along at the car's position
    vehicles.update(dt, { move: input.move, held: (code) => input.enabled && input.keys.has(code), wasPressed: (code) => input.wasPressed(code), fPressed });
    shepVan.update(dt);
    bikes.update();
    // the pavilion's drainpipe and roof (before you move: up the pipe it places you; offline only)
    const climbOk = STORY_ON && !online.active && !football.inMatch && !onboarding.intro && !hideSeek.active; // (hide and seek keeps you in The Bongs and the park, on the ground)
    const roofPrompt = !driving && !vehicles.active
      ? pavilion.update(dt, { input, fPressed, spacePressed: input.wasPressed('Space'), enabled: climbOk, busy: play.riding || !!interiors.inside })
      : '';
    if (!driving && !vehicles.active) {
      player.update(raw * john.youScale, input, follow.yaw, camera);
      hud.setStamina(player.stamina, player.winded, player.extraStamina);
      if (player.peckish && !wasPeckish) hud.toast(`${player.character?.def?.name || 'You'}'s peckish. Grab something from the shop or the chippy.`, 4000);
      wasPeckish = player.peckish;
      vehicles.shoveBins(player.position); // you push a wheelie bin along; it doesn't stop you dead
      shovePeople();
    }
    if (!menu.isOpen) player.health.update(dt); // (a rest brings it back)
    john.update(dt, {
      // (on foot, with nothing else on: he waits until you're free)
      ready: !driving && !vehicles.active && !play.riding && !interiors.inside && !interiors.busy && !football.inMatch && !hideSeek.active
        && !lobbyGames.playing && !onboarding.intro && !story.busy && !pavilion.busy && !pcsos.wanted && !pcsos.held
        && !night.chasingMe() && !(night.active && night.inBush),
      paused: menu.isOpen,
      real: raw,
    });
    owners.update(dt, {
      paused: menu.isOpen,
      // (nothing starts or carries on a fight: a lobby game, a match, indoors, 20p John's scenes, a showdown)
      calm: football.inMatch || lobbyGames.playing || !!interiors.inside || hideSeek.active || onboarding.intro
        || john.inScene || john.stabbing || !!night.showdown?.active,
    });
    follow.update(dt, player, input);
    john.updateCamera(raw); // (his knife scene places the camera itself)
    // after the cars and the player have moved (it shunts traffic you ram); inside a shop the
    // street centres on its door
    vehicles.here = interiors.focus(player.position);
    life.update(dt, vehicles.here);
    night.update(dt); // the clock, the light, the keeper's rounds (after the player and the people have moved)
    feel.applyCamera(camera); // football hit shake / FOV punch, on top of the camera rig (src/game/feel.js)

    // The ball: F kicks it when you're next to it (otherwise F talks to someone nearby).
    // In Once Bounce, F is a keepy-uppy and Space a return; nothing else reacts to them.
    const inMatch = football.inMatch;
    const onFoot = !driving && !vehicles.active && !pavilion.busy; // (up the drainpipe or on the roof: nothing else to use)
    const riding = play.riding; // on a swing, the slide, a bench, the skateboard…
    const ballInReach = !inMatch && onFoot && !riding && football.canReach(player.position);
    let prompt = football.update(dt, {
      kickPressed: fPressed && ballInReach, fPressed, spacePressed: input.wasPressed('Space'), move: input.move, yaw: follow.yaw,
    });

    // NPCs + talking
    let nearest = null, nearestD = 2.6;
    for (const npc of npcs) {
      npc.update(dt, camera, player);
      const d = npc.object.position.distanceTo(player.position);
      if (npc.object.visible && !npc.controlled && !npc.down && d < nearestD && npc.def.lines?.length) { nearest = npc; nearestD = d; }
    }
    // first visit: Lano's intro (F moves it on, so nothing else gets the F), Lano's list, control hints
    const guidePrompt = onboarding.update(dt, { paused: menu.isOpen, busy: !onFoot || inMatch, fPressed });
    // X kick, V punch: on foot, off the equipment, outside a match (and not mid-intro or mid-climb)
    const strikeOk = onFoot && !riding && !inMatch && !onboarding.intro && !player.vault && !player.attached && !john?.inScene && !john?.stabbing && !player.health.down; // (not in 20p John's cutscene: his answers sit where Punch/Kick go on a phone)
    // a job on: V does it (throws a paper at the door you're riding past…)
    const jobRes = jobs.update(dt, {
      paused: menu.isOpen, vPressed: input.wasPressed('KeyV'),
      ready: !menu.isOpen && !interiors.inside && !interiors.busy && !inMatch && !riding && !pavilion.busy && !lobbyGames.playing && !hideSeek.active
        && !onboarding.intro && !john.inScene && !john.stabbing && !player.health.down && !player.frozen,
    });
    const grapRes = grapple.update(dt, {
      grab: input.wasPressed('KeyY'), takedown: input.wasPressed('KeyV'), throwIt: input.wasPressed('KeyX'), letGo: fPressed,
      allowed: strikeOk && !menu.isOpen && !lobbyGames.playing && !hideSeek.active && !jobs.active, online: online.active,
    });
    brawl.update(dt, {
      kick: input.wasPressed('KeyX') && !grapRes.used, punch: input.wasPressed('KeyV') && !jobRes.used && !grapRes.used, allowed: strikeOk,
      hittable: strikeOk && !lobbyGames.playing, // (another player's hit knocks you back, but not in a lobby game)
    });
    let fUse = fPressed && !onboarding.intro && !pavilion.usedF && !grapRes.used;
    // Story Mode: the mission (talk to Lano, grab the ball…) gets the F first
    const storyRes = story.update(dt, { fPressed: fUse, onFoot: onFoot && !riding && !inMatch });
    if (storyRes.used) fUse = false;
    // working gates (the playground's self-closing gate)
    const gate = !ballInReach && !inMatch && onFoot && !riding ? world.gates?.near(player.position) : null;
    // the play equipment: what you're on, or the nearest thing to use (src/game/playground)
    const playPrompt = play.update(dt, {
      input, fPressed: fUse && !gate && !ballInReach && !inMatch, spacePressed: input.wasPressed('Space'),
      busy: !onFoot || !!gate || ballInReach || inMatch,
    });
    // shop and pub doors; inside, the counter and the way out (F goes to people and gates first)
    const doorPrompt = onFoot && !riding && !inMatch && !ballInReach && !gate
      ? interiors.interact(fUse && !playPrompt && !nearest, !playPrompt && !nearest) : null;
    if (play.riding || (playPrompt && !gate)) {
      prompt = playPrompt;
    } else if (gate) {
      const open = world.gates.isOpen(gate);
      prompt = open ? 'F close the gate' : 'F open the gate';
      if (fUse) { world.gates.toggle(gate); player.character.trigger('Use'); } // a push on the gate
    } else if (nearest && !ballInReach && !inMatch && onFoot) {
      prompt = `Press F to talk to ${nearest.name}${nearest === lano ? play.buddyHint : ''}`;
      if (fUse) {
        hud.say(nearest.name, nearest.nextLine());
        player.character.trigger('Wave');
        nearest.character?.trigger?.('Wave'); // and they wave back
      }
    } else if (doorPrompt !== null) {
      prompt = doorPrompt;
    } else if (!ballInReach && !inMatch && onFoot && !driving && !lobbyGames.blocksCars && !hideSeek.active) {
      // Shep's tent (out of his van's boot) first, then next to a parked car: break in / get in
      prompt = shepVan.interact(fUse) || vehicles.interact(fUse) || prompt;
    }
    if (!onFoot || driving) prompt = vehicles.prompt;
    if (pavilion.busy || roofPrompt) prompt = roofPrompt; // up the pipe, on the roof, or at the foot of the pipe
    // a lobby game: who's it, the next checkpoint, kick-off… (Once Bounce prompts come from the football)
    // (hide and seek: "F look in the den" next to a hiding spot comes first)
    const gamePrompt = lobbyGames.update(dt);
    const hidePlaying = lobbyGames.g?.k === 'hide';
    if (gamePrompt && !inMatch && !play.riding && !(hidePlaying && playPrompt)) prompt = gamePrompt;
    else if (gamePrompt && hidePlaying && play.riding) prompt = gamePrompt;
    // hide and seek with Lano (1/2/3 pick on its card)
    const hsPick = input.wasPressed('Digit1') ? 'hide' : input.wasPressed('Digit2') ? 'seek' : input.wasPressed('Digit3') ? 'random' : null;
    const hidePrompt = hideSeek.update(dt, { pick: hsPick });
    if (hidePrompt && !playPrompt) prompt = hidePrompt;
    hud.setDash(menu.isOpen ? null : vehicles.dash);
    world.gates?.update(dt, [player.position, ...npcs.map((n) => n.object.position), ...online.positions()]);
    // right up against a low fence: say whether you can climb it (unless the ball's at your feet)
    // (added to whatever F does here — a gate, a door, someone to talk to — rather than hiding it)
    if (!ballInReach && !inMatch && onFoot && player.vaultHint === 'ok') prompt = prompt && !play.riding ? `${prompt} · Space: climb over the fence` : 'Space: climb over the fence';
    else if (!ballInReach && !inMatch && onFoot && !prompt && player.vaultHint === 'blocked') prompt = 'No room to land on the other side';
    if (jobRes.prompt) prompt = prompt ? `${jobRes.prompt} · ${prompt}` : jobRes.prompt;
    if (guidePrompt) prompt = guidePrompt;
    if (storyRes.prompt) prompt = storyRes.prompt;
    if (grapRes.used) prompt = document.body.classList.contains('touch') ? '' : grapRes.prompt; // (on a phone the buttons say it)
    hud.setPrompt(menu.isOpen ? '' : prompt);
    if (document.body.classList.contains('touch')) {
      if (inMatch) {
        const ph = football.phase, mine = football.m.turn === 0 && !football.watching, net = !!football.link;
        touchBtn('touch-f', ph === 'intro' ? (net ? '' : 'Start') : ph === 'over' ? (net ? '' : 'Rematch') : ph === 'serve' ? (mine ? 'Drop' : '') : mine ? 'Tap' : '');
        touchBtn('touch-jump', mine && (ph === 'juggle' || ph === 'flight') ? 'Return' : '');
        touchBtn('touch-b', 'Leave');
        touchBtn('touch-r', football.link ? '' : 'Restart'); // (online, the server keeps the score)
        touchBtn('touch-l', '');
        touchBtn('touch-punch', '');
        touchBtn('touch-kick', '');
        touchBtn('touch-g', '');
      } else if (vehicles.driving) {
        touchBtn('touch-jump', vehicles.driving.bike ? (vehicles.driving.type.petrol || vehicles.driving.type.electric ? 'Wheelie' : 'Hop') : 'Drift'); // (it sends Space: the handbrake; on a bike tap to hop, hold to wheelie)
        touchBtn('touch-f', vehicles.driving.bike ? 'Get off' : 'Get out');
        touchBtn('touch-b', '');
        touchBtn('touch-r', 'Road');
        touchBtn('touch-l', ''); // (L does nothing while driving)
        touchBtn('touch-punch', jobRes.can ? jobRes.button : '');
        touchBtn('touch-kick', '');
        touchBtn('touch-g', '');
      } else if (vehicles.riding) {
        touchBtn('touch-f', 'Get out'); // (a passenger: nothing else to do but enjoy the ride)
        for (const b of ['touch-jump', 'touch-b', 'touch-r', 'touch-l', 'touch-punch', 'touch-kick', 'touch-g']) touchBtn(b, '');
      } else {
        touchBtn('touch-jump', play.riding ? play.touch.jump : pavilion.state === 'pipe' ? '' : /Space: jump down/.test(prompt) ? 'Jump down' : player.vaultHint === 'ok' ? 'Climb' : 'Jump');
        const storyF = storyRes.prompt ? ({ grab: 'Grab', give: 'Give', go: 'Again', next: 'Next' }[/^F (\w+)/.exec(storyRes.prompt)?.[1]] || 'Talk') : '';
        touchBtn('touch-f', onboarding.intro ? 'Next' : storyF || (/^F climb (the|down)/.test(prompt) ? 'Climb' : '') || (play.riding || play.touch.f ? play.touch.f : ballInReach ? 'Kick' : gate ? (world.gates.isOpen(gate) ? 'Close' : 'Open') : nearest ? 'Talk' : /^F (get in|break|pull)/.test(prompt) ? 'Car' : /^F (get on|hot-wire) the /.test(prompt) ? 'Ride' : /^F go /.test(prompt) ? 'Door' : /^F talk to /.test(prompt) ? 'Talk' : /^F buy /.test(prompt) ? 'Buy' : ''));
        touchBtn('touch-l', lano && !hideSeek.active && !night.active && (play.buddy.following || (!online.active && lano.object.position.distanceTo(player.position) < 12)) ? (play.buddy.following ? 'Bye Lano' : 'Lano') : '');
        const cageNear = football.nearCage(player.position, 6) || football.canReach(player.position);
        touchBtn('touch-b', online.active ? (lobbyGames.playing ? 'Sit out' : '') : hideSeek.active ? '' : cageNear ? 'Once Bounce' : '');
        touchBtn('touch-k', online.active || mode === 'story' ? '' : hideSeek.active ? 'Stop hide & seek' : lano && !night.active && lano.object.position.distanceTo(player.position) < 12 ? 'Hide & seek' : '');
        touchBtn('touch-r', '');
        touchBtn('touch-punch', jobRes.can ? jobRes.button : strikeOk ? 'Punch' : '');
        touchBtn('touch-kick', strikeOk && !ballInReach ? 'Kick' : ''); // (next to the ball, F says Kick)
        touchBtn('touch-g', grapple.state === 'held' ? 'Break free' : grapple.active ? 'Grip' : strikeOk && !online.active ? 'Grab' : '');
        if (grapple.active) { // (V, X and F are the moves while you've hold of someone)
          touchBtn('touch-punch', grapple.state === 'hold' ? 'Take down' : '');
          touchBtn('touch-kick', grapple.state === 'hold' ? 'Throw' : '');
          touchBtn('touch-f', grapple.state === 'held' ? '' : 'Let go');
        }
      }
    }

    // World animation (wind, signals), tree detail + grass around the player, sun/shadows
    // (inside a shop, the street streams and the map points at its door)
    const here = interiors.focus(player.position);
    world.update(dt, here);
    atmosphere.update(dt, player.position, camera);

    const ll = projection.toLatLon(here.x, here.z);
    hud.updatePosition(ll, player.facing);
    whereTimer -= dt;
    if (whereTimer <= 0) {
      whereTimer = 0.4;
      hud.updateWhere(interiors.describe() || world.describe(here.x, here.z));
    }
    minimap.update(here.x, here.z, player.facing, follow.yaw);
    online.update(raw, camera); // (not slowed down: the lobby keeps real time)
    if (!menu.isOpen) { // witnesses and the PCSOs
      wanted.update(dt, { mode, online: online.active });
      wanted.after(pcsos.update(dt, { enabled: (STORY_ON && !online.active) || (pcsos.away && pcsos.busy), hidden: !!interiors.inside, reach: wanted.reach }));
    }
    play.afterNet(); // other players on swings, benches, skateboards
    board.update(dt); // hidden crows, cosmetics on everyone, new day
    money.update();
    for (const l of npcLabels) { l.position.copy(l.npc.object.position); l.position.y += l.npc.character.def.height + 0.5; }
    const shownNpcs = npcLabels.filter((l) => l.npc.object.visible); // (Lano hiding in a den: no name giving him away)
    hud.updateLabels([...placeLabels, ...shownNpcs, ...online.labels(), ...onboarding.labels(), ...life.labels(), ...pcsos.labels(), ...story.labels(), ...owners.labels()], camera, player.position);
    john.updatePlate(dt, menu.isOpen || !!interiors.inside);

    weather.update(dt, camera);
    sound.update(dt);
    interiors.update(dt, camera); // the fade, the person behind the counter; keeps the street hidden while inside
    graphics.render(dt);
    const msg = graphics.trackPerformance(realDt); // real frame time: the resolution governor needs the slow frames as they were
    if (msg) hud.toast(msg, 5000);
    input.endFrame();
  });
}

main().catch((err) => {
  console.error(err);
  hud.showError(err.message || String(err));
});
