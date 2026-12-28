import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function loadBuiltinFigures(webDir) {
  const specs = [
    { id: 'kitten', dir: path.join(webDir, 'kitten'), base: '/web/kitten/' },
    { id: 'coo', dir: path.join(webDir, 'coo'), base: '/web/coo/' },
    { id: 'whale', dir: path.join(webDir, 'whale'), base: '/web/whale/' }
  ];
  const out = [];
  for (const s of specs) {
    const manifestPath = path.join(s.dir, 'figure.json');
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      out.push({
        id: m.id || s.id,
        base: s.base,
        name: m.name,
        thumb: m.thumb ?? null,
        entry: m.entry,
        export: m.export,
        model: m.model ?? null,
        axes: m.axes ?? [],
        presets: m.presets ?? [],
        vocab: (m.vocab || []).map(({ id: w, kind, seconds, lasting }) => ({
          id: w,
          kind,
          seconds,
          ...(lasting ? { lasting } : {})
        })),
        sounds: m.sounds ?? {},
        can: m.can ?? {},
        needs: m.needs ?? {},
        voice: m.voice ?? null,
        effects: m.effects ?? null,
        intrinsicScale: m.intrinsicScale ?? 1,
        bubble: m.bubble ?? null,
        removable: false
      });
    } catch {
      // ignore invalid manifest
    }
  }
  return out;
}

export class PetSessionManager {
  constructor() {
    this.state = {
      skin: { figure: 'kitten', scheme: 'original' },
      prefs: {
        scale: 1,
        roam: 'normal',
        theme: 'day',
        sound: true,
        volume: 0.7,
        fade: 0,
        fullscreenFade: 0.4,
        fadeWhenFullscreen: true,
        clickThrough: false,
        saidBubbles: true,
        statusBubbles: true,
        bubbleScale: 1,
        fontScale: 1,
        typeSpeed: 'normal',
        bubbleStay: 'auto',
        doubleClickChat: true,
        hoverButtons: ['chat', 'dress'],
        user: '你',
        cua: { enabled: false, risksConfirmed: false },
        asr: { enabled: false },
        window: { overTaskbar: true, hideFromCapture: false }
      },
      startX: 0.76,
      startY: null,
      looks: [
        { name: '紫蓝猫猫(原版)', skin: { figure: 'kitten', scheme: 'original' }, scale: 1 },
        { name: 'Gemini 哈基米', skin: { figure: 'kitten', scheme: 'gemini' }, scale: 1 }
      ],
      recentEvents: []
    };
    this.petSocket = null;
    this.petIsWindow = false;
    this.watchers = new Set();
    this.lastFigureReport = null;
  }

  isPetConnected() {
    return Boolean(this.petSocket && this.petSocket.readyState === 1);
  }

  buildSnapshot() {
    return {
      skin: this.state.skin,
      ...this.state.prefs,
      startX: this.state.startX,
      startY: this.state.startY,
      looks: this.state.looks,
      onDesktop: this.petIsWindow
    };
  }

  pushEvent(kind, detail) {
    this.state.recentEvents.unshift({
      at: new Date().toISOString(),
      kind,
      detail
    });
    if (this.state.recentEvents.length > 40) this.state.recentEvents.length = 40;
  }

  sendToPet(payload) {
    if (this.isPetConnected()) {
      this.petSocket.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  broadcastPrefs() {
    const msg = JSON.stringify({ t: 'prefs', ...this.buildSnapshot() });
    if (this.isPetConnected()) this.petSocket.send(msg);
    for (const w of this.watchers) {
      if (w.readyState === 1) w.send(msg);
    }
  }

  say(text, action = '') {
    const clean = String(text || '').trim();
    if (!clean) return false;
    if (action) {
      this.sendToPet({ t: 'act', actions: [action] });
    }
    const id = `say_${crypto.randomBytes(4).toString('hex')}`;
    return this.sendToPet({
      t: 'say',
      id,
      beats: [{ text: clean, cues: [] }]
    });
  }

  act(actions = []) {
    const list = Array.isArray(actions) ? actions.filter(Boolean) : [actions].filter(Boolean);
    if (!list.length) return false;
    return this.sendToPet({ t: 'act', actions: list });
  }

  move(to = 'center', run = false) {
    let target = to;
    if (to === 'left') target = 0.18;
    else if (to === 'center') target = 0.5;
    else if (to === 'right') target = 0.82;
    const id = `walk_${crypto.randomBytes(4).toString('hex')}`;
    return this.sendToPet({ t: 'walk', id, to: target, run: Boolean(run) });
  }

  setStatus(statusObj) {
    return this.sendToPet({ t: 'status', status: statusObj || null });
  }
}
