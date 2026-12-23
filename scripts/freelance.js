/* FreeLance RPG module script — sheet hook ported from prototype server hook. */
(function () {
  if (window.__freelanceSheetHook) return;
  window.__freelanceSheetHook = true;

  window.__freelancePortraitPopout = function (src, name) {
    document.querySelectorAll('.freelance-portrait-popout').forEach(function (e) { e.remove(); });
    var overlay = document.createElement('div');
    overlay.className = 'freelance-portrait-popout';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.55);cursor:pointer;';
    var box = document.createElement('div');
    box.style.cssText = 'width:576px;height:576px;flex:0 0 576px;display:flex;align-items:center;justify-content:center;background:#111;border:2px solid #c9a227;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,0.8);overflow:hidden;';
    var img = document.createElement('img');
    img.src = src; img.alt = name || ''; img.title = name || '';
    img.style.cssText = 'width:576px;height:576px;object-fit:contain;display:block;';
    box.appendChild(img); overlay.appendChild(box);
    function close() { overlay.remove(); document.removeEventListener('keydown', onKey, true); }
    function onKey(ev) { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } }
    overlay.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(overlay);
  };

  // Nearest ancestor that contains both a FreeLance marker and the sheet
  // portrait; null when this is not a FreeLance sheet.
  function freelanceSheet(el) {
    var node = el;
    for (var i = 0; i < 16 && node; i++) {
      if (node.querySelector &&
          node.querySelector('.freelance-portrait-thumb, .freelance-wrap') &&
          node.querySelector('.profile-img')) return node;
      node = node.parentElement;
    }
    return null;
  }
  function isTemplateBuilder(el) {
    var node = el;
    for (var i = 0; i < 16 && node; i++) {
      if (node.classList && node.classList.contains('_template')) return true;
      node = node.parentElement;
    }
    return false;
  }

  // Template builder only: CSB Label.js builder branch renders the raw
  // label value, so derived labels show ${formula}$ text, and Meter.js
  // hardcodes a 50 / 100 bar. Neither is real data. On _template sheets
  // carrying FreeLance markers, display "(computed)" instead. Formula
  // definitions in the template are untouched; character sheets compute
  // and display real numbers exactly as before (never touched here).
  function cleanTemplateDisplay() {
    document.querySelectorAll('._template').forEach(function (sheet) {
      if (!sheet.querySelector('.freelance-portrait-thumb, .freelance-wrap')) return;
      var walker = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      var nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(function (n) {
        // CSB builder placeholder for an empty rich-text area is a
        // checkbox glyph (RichTextArea.js); the paragraph icon beside it
        // is hidden by CSS above. Strip the glyph so template labels
        // read clean. The component click (edit config) is unaffected.
        if (n.nodeValue && n.nodeValue.indexOf('\u2610') >= 0 &&
            n.parentElement && n.parentElement.closest('.custom-system-text-area')) {
          n.nodeValue = n.nodeValue.replace(/\u2610/g, '');
        }
        if (n.nodeValue && (n.nodeValue.indexOf('${') >= 0 || n.nodeValue.indexOf('%{') >= 0)) {
          var cleaned = n.nodeValue
            .replace(/\$\{[^}]*\}\$/g, '(computed)')
            .replace(/%\{[\s\S]*?\}%/g, '(computed)');
          if (cleaned !== n.nodeValue) n.nodeValue = cleaned;
        }
      });
      sheet.querySelectorAll('.custom-system-meter').forEach(function (meter) {
        var text = meter.querySelector('.custom-system-meter-content');
        if (text && /^\s*50(\s*\/\s*100|%)?\s*$/.test(text.textContent))
          text.textContent = '(computed)';
        var fill = meter.querySelector('.custom-system-meter-fill');
        if (fill && fill.style.width !== '0%') fill.style.width = '0%';
      });
    });
  }

  // Thumbnail label is static HTML (clean in the template builder); copy
  // the real portrait from the sheet's profile-img onto it at render.
  function syncThumbs() {
    document.querySelectorAll('.freelance-portrait-thumb').forEach(function (thumb) {
      var sheet = freelanceSheet(thumb);
      if (!sheet) return;
      var profile = sheet.querySelector('.profile-img');
      if (profile && profile.src && thumb.src !== profile.src) thumb.src = profile.src;
      if (profile && profile.title) { thumb.title = profile.title; thumb.alt = profile.title; }
    });
  }

  // ---- Bar automation + carry status (David, Dec 11, 2026) ----
  // Pure math, exposed for simulation tests.
  window.__freelanceBarMath = {
    num: function (v, d) { var n = Number(v); return Number.isFinite(n) ? n : (d || 0); },
    gritMax: function (p) { return Math.max(5, 10 + Math.round((this.num(p.body,50)-50)/10) + Math.round((this.num(p.health,50)-50)/10), this.num(p.grit_floor)); },
    stabilityMax: function (p) { var f = 6 + Math.round((this.num(p.mind,50)-50)/10) + Math.round((this.num(p.presence,50)-50)/10); var cap = this.num(p.stability_cap, 99); if (!cap) cap = 99; return Math.min(Math.max(f, this.num(p.stability_floor)), cap); },
    damage: function (p, amount) { var soak = this.num(p.soak); var net = Math.max(0, this.num(amount) - soak); return { soak: soak, net: net, grit: Math.max(0, this.num(p.grit) - net) }; },
    heal: function (p, amount) { return Math.min(this.gritMax(p), this.num(p.grit) + Math.max(0, this.num(amount))); },
    // Healing (David, Dec 14, 2026): no long-rest full heal. Pain relief
    // is near-instant and separate; Grit returns over days by wound tier.
    woundTier: function (p) { var missing = Math.max(0, this.gritMax(p) - this.num(p.grit)); return missing === 0 ? 0 : missing <= 2 ? 1 : missing <= 4 ? 2 : missing <= 7 ? 3 : 4; },
    tierFromHit: function (net) { return net <= 0 ? 0 : net <= 2 ? 1 : net <= 4 ? 2 : net <= 7 ? 3 : 4; },
    tierName: function (t) { return ['Unhurt', 'Scratch', 'Hurt', 'Serious', 'Critical'][Math.max(0, Math.min(4, t))]; },
    painName: function (n) { return ['none', 'ache', 'hurting', 'severe'][Math.max(0, Math.min(3, n))]; },
    tierPain: function (t) { return [0, 1, 2, 3, 3][Math.max(0, Math.min(4, t))]; },
    // care: 0 hard day/travel/fighting, 1 poor food/shelter, 2 rest+fed+shelter,
    // 3 good Medicine care, 4 clinic/nanites/regen-grade care.
    recoveryRate: function (p, care) {
      var tier = this.woundTier(p); if (!tier) return 0;
      var base = [0, 2, 1, 0.5, 1 / 3][tier];
      care = Math.max(0, Math.min(4, this.num(care, 2)));
      var rate = care === 0 ? 0 : care === 1 ? base / 2 : care === 2 ? base : care === 3 ? base + 0.5 : base + 1;
      var health = this.num(p.health, 50);
      if (rate > 0 && health >= 75) rate += 0.25;
      if (rate > 0 && health <= 35) rate = Math.max(0, rate - 0.25);
      return Math.min(3, Math.round(rate * 100) / 100);
    },
    recoveryDay: function (p, care) {
      var tier = this.woundTier(p), max = this.gritMax(p), grit = this.num(p.grit);
      var rate = this.recoveryRate(p, care);
      var progress = Math.round((this.num(p.recovery_progress) + rate) * 100) / 100;
      var gain = Math.min(max - grit, Math.floor(progress));
      progress = grit + gain >= max ? 0 : Math.round((progress - gain) * 100) / 100;
      var next = Object.assign({}, p, { grit: grit + gain });
      var pain = this.num(p.pain_level);
      if (gain > 0 || rate > 0) pain = Math.min(pain, this.tierPain(this.woundTier(next)));
      if (grit + gain >= max) pain = 0;
      return { tier: tier, rate: rate, gain: gain, grit: grit + gain, max: max,
        progress: progress, pain: pain, newTier: this.woundTier(next),
        days: this.num(p.days_recovering) + 1 };
    },
    relievePain: function (p, amount) { return Math.max(0, this.num(p.pain_level) - Math.max(0, this.num(amount))); },
    mark: function (p) { return Math.max(0, this.num(p.stability) - 1); },
    recover: function (p) { return Math.min(this.stabilityMax(p), this.num(p.stability) + 1); },
    strain: function (p, delta) { return Math.max(0, this.num(p.strain) + delta); },
    credits: function (p, delta) { return Math.max(0, this.num(p.credits) + delta); },
    capacity: function (p) { return Math.round((this.num(p.body,50) + this.num(p.effective_body_adjust))/5) + 4; },
    bulkUsed: function (p) { return Math.round((this.num(p.bulk_carried) + (this.num(p.slot_head_bulk)+this.num(p.slot_neck_bulk)+this.num(p.slot_torso_bulk)+this.num(p.slot_arm_left_bulk)+this.num(p.slot_arm_right_bulk)+this.num(p.slot_hand_left_bulk)+this.num(p.slot_hand_right_bulk)+this.num(p.slot_leg_left_bulk)+this.num(p.slot_leg_right_bulk)+this.num(p.slot_foot_left_bulk)+this.num(p.slot_foot_right_bulk))/2) * 10) / 10; },
    weightUsed: function (p) { return Math.round((this.num(p.carried_weight) + this.num(p.slot_head_weight)+this.num(p.slot_neck_weight)+this.num(p.slot_torso_weight)+this.num(p.slot_arm_left_weight)+this.num(p.slot_arm_right_weight)+this.num(p.slot_hand_left_weight)+this.num(p.slot_hand_right_weight)+this.num(p.slot_leg_left_weight)+this.num(p.slot_leg_right_weight)+this.num(p.slot_foot_left_weight)+this.num(p.slot_foot_right_weight)) * 10) / 10; }
  };
  function actorForSheet(sheet) {
    try {
      var node = sheet;
      for (var i = 0; i < 8 && node; i++) {
        var id = node.dataset && (node.dataset.actorId || node.dataset.documentId);
        if (!id && node.id) { var m = String(node.id).match(/actor[-_]([A-Za-z0-9]{16})/); if (m) id = m[1]; }
        if (id && window.game && game.actors && game.actors.get(id)) return game.actors.get(id);
        node = node.parentElement;
      }
      if (window.foundry && foundry.applications && foundry.applications.instances) {
        var found = null;
        foundry.applications.instances.forEach(function (app) {
          if (found || !app) return;
          var el = app.element && (app.element[0] || app.element);
          var doc = app.document || app.actor || (app.options && app.options.document);
          if (el && doc && doc.documentName === 'Actor' && (el === sheet || el.contains(sheet) || sheet.contains(el))) found = doc;
        });
        if (found) return found;
      }
      var profile = sheet.querySelector('.profile-img');
      var name = profile && profile.title;
      if (name && window.game && game.actors) {
        var matches = game.actors.filter(function (a) { return a.name === name && a.type === 'character'; });
        if (matches.length === 1) return matches[0];
      }
    } catch (e) { console.warn('FreeLance actor lookup failed', e); }
    return null;
  }
  function chat(actor, text) {
    try {
      if (window.ChatMessage) ChatMessage.create({
        content: '<p><strong>' + actor.name + '</strong> — ' + text + '</p>',
        speaker: ChatMessage.getSpeaker({ actor: actor })
      });
    } catch (e) { console.warn('FreeLance chat failed', e); }
  }

  // ---- Auto attack resolution (David, Dec 14, 2026) ----
  // Select target (T), weapon active on Inventory tab, click Attack:
  // skill roll vs Defense stack, margin bonus, tier damage die, Soak,
  // ammo tick, Grit/pain/wound applied to target, math in chat.
  window.__freelanceAttackMath = {
    num: function (v, d) { var n = Number(v); return Number.isFinite(n) ? n : (d || 0); },
    defense: function (p) { return 50 + Math.round((this.num(p.reflex,50)-50)/2) + this.num(p.armor)*5; },
    skillTarget: function (p, skill) {
      var linked = { firearms:'reflex', athletics:'body', talk:'presence', animals:'presence' }[skill] || 'reflex';
      return this.num(p[skill],50) + Math.round((this.num(p[linked],50)-50)/5);
    },
    resolve: function (o) {
      var margin = o.skillTarget - o.roll, stack = o.defense - 50;
      var hit = margin > stack;
      var bonus = hit ? Math.min(3, Math.floor((margin - stack) / 20)) : 0;
      var gross = hit ? o.damageRoll + bonus : 0;
      var net = hit ? Math.max(0, gross - o.soak) : 0;
      return { margin: margin, stack: stack, hit: hit, bonus: bonus, gross: gross, net: net };
    },
    intimidate: function (margin) {
      if (margin < 0) return { effect: 'holds', mark: 0 };
      if (margin >= 30) return { effect: 'rout — flee, freeze, or surrender', mark: 2 };
      if (margin >= 15) return { effect: 'shaken — Stability mark, Trouble on physical rolls', mark: 1 };
      return { effect: 'hesitates — Trouble on next action', mark: 0 };
    }
  };
  async function applyAttack(sheet, mode) {
    var actor = actorForSheet(sheet);
    if (!actor) { ui.notifications.warn('FreeLance: could not identify this sheet actor.'); return; }
    var targets = Array.from((window.game && game.user && game.user.targets) || []);
    var tActor = targets.length && targets[0].actor;
    if (!tActor) { ui.notifications.warn('FreeLance: target a token first (hover + T), then Attack.'); return; }
    if (tActor.id === actor.id) { ui.notifications.warn('FreeLance: that target is yourself.'); return; }
    var p = (actor.system && actor.system.props) || {};
    var tp = (tActor.system && tActor.system.props) || {};
    var A = window.__freelanceAttackMath, M = window.__freelanceBarMath;
    var raw = window.prompt(mode === 'intimidate'
      ? 'Intimidate ' + tActor.name + ' — blank normal, E Edge, T Trouble, or a number modifier:'
      : 'Attack ' + tActor.name + ' with ' + (p.weapon_name || 'active weapon') + ' — blank normal, E Edge, T Trouble, F frozen target (Edge, Defense -10), C cover (Defense +10), or a number modifier:', '');
    if (raw === null) return;
    raw = String(raw).trim().toUpperCase();
    var edge = raw === 'E' || raw === 'F', trouble = raw === 'T';
    var mod = /^-?\d+$/.test(raw) ? Number(raw) : 0;
    var defMod = raw === 'F' ? -10 : raw === 'C' ? 10 : 0;
    async function rollD(faces) { return (await new Roll('1d' + faces).evaluate()).total; }
    async function rollAttack() {
      var r1 = await rollD(100);
      if (!edge && !trouble) return { roll: r1, note: '' };
      var r2 = await rollD(100);
      return { roll: edge ? Math.min(r1, r2) : Math.max(r1, r2),
               note: ' (' + (edge ? 'Edge' : 'Trouble') + ' ' + r1 + '/' + r2 + ')' };
    }
    var lines = [];
    if (mode === 'intimidate') {
      var chromeBonus = Math.min(10, A.num(p.notice_total) * 2);
      var iTarget = A.skillTarget(p, 'talk') + chromeBonus + mod;
      var ir = await rollAttack();
      var iMargin = iTarget - ir.roll;
      var eff = A.intimidate(iMargin);
      lines.push('<strong>' + actor.name + '</strong> intimidates <strong>' + tActor.name + '</strong>: Talk target ' + iTarget +
        (chromeBonus ? ' (incl. +' + chromeBonus + ' visible chrome)' : '') + ', d100 ' + ir.roll + ir.note +
        ', margin ' + iMargin + ' — <strong>' + eff.effect + '</strong>.');
      if (eff.mark) {
        var newStab = Math.max(0, A.num(tp.stability) - eff.mark);
        try { await tActor.update({ 'system.props.stability': newStab });
          lines.push(tActor.name + ' Stability ' + A.num(tp.stability) + ' → ' + newStab + '.');
        } catch (e) { lines.push('(GM: apply Stability -' + eff.mark + ' to ' + tActor.name + ' — no permission to update that actor.)'); }
      }
    } else {
      var capacity = Math.floor(A.num(p.weapon_capacity));
      var loaded = Math.floor(A.num(p.weapon_loaded));
      var shots = 1;
      if (capacity > 0) {
        if (loaded <= 0) { chat(actor, 'pulls the trigger on ' + (p.weapon_name || 'the weapon') + ' at ' + tActor.name + ' — CLICK. Empty. Claim the ammo, not just the rifle.'); return; }
        shots = Math.min(Math.max(1, Math.floor(A.num(p.weapon_shots_per_turn, 1))), loaded);
      }
      var skill = String(p.weapon_attack_skill || (capacity > 0 ? 'firearms' : 'athletics')).toLowerCase();
      var die = Math.max(2, Math.floor(A.num(p.weapon_damage_die, capacity > 0 ? 8 : 6)));
      var sTarget = A.skillTarget(p, skill) + mod;
      var defense = A.defense(tp) + defMod;
      var totalNet = 0, worstTier = 0;
      for (var s = 0; s < shots; s++) {
        var r = await rollAttack();
        var dmgRoll = await rollD(die);
        var res = A.resolve({ skillTarget: sTarget, roll: r.roll, defense: defense, damageRoll: dmgRoll, soak: A.num(tp.soak) });
        if (res.hit) { totalNet += res.net; worstTier = Math.max(worstTier, M.tierFromHit(res.net)); }
        lines.push('<strong>' + actor.name + '</strong> attacks <strong>' + tActor.name + '</strong> with ' + (p.weapon_name || 'active weapon') +
          (shots > 1 ? ' (shot ' + (s+1) + '/' + shots + ')' : '') + ': ' + skill + ' target ' + sTarget + ', d100 ' + r.roll + r.note +
          ', margin ' + res.margin + ' vs Defense ' + defense + ' (stack ' + res.stack + ') — ' +
          (res.hit ? '<strong>HIT</strong>. Damage 1d' + die + ' = ' + dmgRoll + (res.bonus ? ' +' + res.bonus + ' margin bonus' : '') +
                     ' = ' + res.gross + ', Soak ' + A.num(tp.soak) + ' absorbs, <strong>net ' + res.net + '</strong>.'
                   : '<strong>MISS</strong> — margin does not beat the stack.'));
      }
      if (capacity > 0) {
        try { await actor.update({ 'system.props.weapon_loaded': loaded - shots }); } catch (e) {}
        lines.push('Ammo: loaded ' + loaded + ' → ' + (loaded - shots) + ' / ' + capacity + '.');
      }
      if (totalNet > 0) {
        var newGrit = Math.max(0, A.num(tp.grit) - totalNet);
        var hitTier = newGrit === 0 ? 4 : worstTier;
        var newPain = Math.max(A.num(tp.pain_level), M.tierPain(hitTier));
        try {
          await tActor.update({ 'system.props.grit': newGrit, 'system.props.pain_level': newPain,
            'system.props.wound_tier': Math.max(A.num(tp.wound_tier), hitTier) });
          lines.push(tActor.name + ' Grit ' + A.num(tp.grit) + ' → ' + newGrit + '. Wound: ' + M.tierName(hitTier) +
            ', pain ' + newPain + ' (' + M.painName(newPain) + ')' +
            (newGrit === 0 ? ' — <strong>DOWN: capture/complication, not death.</strong>' : '.'));
        } catch (e) { lines.push('(GM: apply net ' + totalNet + ' to ' + tActor.name + ' — no permission to update that actor.)'); }
      }
    }
    try { ChatMessage.create({ content: lines.map(function (l) { return '<p>' + l + '</p>'; }).join(''),
      speaker: ChatMessage.getSpeaker({ actor: actor }) }); } catch (e) { console.warn('FreeLance attack chat failed', e); }
  }

  async function applyBar(sheet, action) {
    var actor = actorForSheet(sheet);
    if (!actor) { ui.notifications.warn('FreeLance: could not identify this sheet actor.'); return; }
    var p = (actor.system && actor.system.props) || {};
    var M = window.__freelanceBarMath;
    var update = null, msg = '';
    if (action === 'damage' || action === 'heal') {
      var raw = window.prompt(action === 'damage' ? 'Damage amount (Soak subtracts automatically):' : 'Heal Grit amount:', '');
      if (raw === null || raw === '') return;
      var amount = Number(raw);
      if (!Number.isFinite(amount) || amount < 0) { ui.notifications.warn('Enter a number 0 or higher.'); return; }
      if (action === 'damage') {
        var d = M.damage(p, amount);
        var hitTier = d.grit === 0 && d.net > 0 ? 4 : M.tierFromHit(d.net);
        var newPain = Math.max(M.num(p.pain_level), M.tierPain(hitTier));
        update = { 'system.props.grit': d.grit, 'system.props.pain_level': newPain,
          'system.props.wound_tier': Math.max(M.num(p.wound_tier), hitTier) };
        msg = 'takes ' + amount + ' damage, Soak ' + d.soak + ' absorbs, net ' + d.net + '. Grit ' + M.num(p.grit) + ' → ' + d.grit +
          '. Wound: ' + M.tierName(hitTier) + ', pain ' + newPain + ' (' + M.painName(newPain) + ')' +
          (d.grit === 0 ? ' — DOWN: capture/complication, not death.' : '.');
      } else {
        var h = M.heal(p, amount);
        update = { 'system.props.grit': h };
        msg = 'GM override heal ' + amount + '. Grit ' + M.num(p.grit) + ' → ' + h + ' / ' + M.gritMax(p) + '. (Normal healing is Recovery Day.)';
      }
    } else if (action === 'recovery-day') {
      if (M.woundTier(p) === 0) { ui.notifications.info('FreeLance: no Grit missing — nothing to recover.'); return; }
      var careRaw = window.prompt('Recovery Day — care today?\n0 = hard day / travel / fighting (no recovery)\n1 = poor food or shelter (half rate)\n2 = rest, fed, sheltered (normal rate)\n3 = good Medicine care (+0.5)\n4 = clinic / nanites / regeneration (+1)', '2');
      if (careRaw === null || careRaw === '') return;
      var care = Number(careRaw);
      if (!Number.isFinite(care) || care < 0 || care > 4) { ui.notifications.warn('Enter care 0–4.'); return; }
      var r = M.recoveryDay(p, care);
      update = { 'system.props.grit': r.grit, 'system.props.recovery_progress': r.progress,
        'system.props.pain_level': r.pain, 'system.props.wound_tier': r.newTier,
        'system.props.days_recovering': r.days };
      msg = 'recovery day ' + r.days + ' (' + M.tierName(r.tier) + ', care ' + care + ', rate ' + r.rate + '/day): +' + r.gain +
        ' Grit → ' + r.grit + ' / ' + r.max + ', progress ' + r.progress + ' toward next, pain ' + r.pain + ' (' + M.painName(r.pain) + ')' +
        (r.grit >= r.max ? ' — healed. Conditions on the sheet may still linger.' : '.');
    } else if (action === 'relieve-pain') {
      var painNow = M.num(p.pain_level);
      if (!painNow) { ui.notifications.info('FreeLance: pain is already none.'); return; }
      var relRaw = window.prompt('Relieve Pain — relief strength?\n1 = OTC / rest / ice / a medic\'s hands\n2 = prescription or pain chem\n3 = pain editor / heavy chem (masking risk)', '1');
      if (relRaw === null || relRaw === '') return;
      var rel = Number(relRaw);
      if (!Number.isFinite(rel) || rel < 1 || rel > 3) { ui.notifications.warn('Enter relief 1–3.'); return; }
      var painAfter = M.relievePain(p, rel);
      update = { 'system.props.pain_level': painAfter };
      msg = 'pain relief ' + rel + ': pain ' + painNow + ' (' + M.painName(painNow) + ') → ' + painAfter + ' (' + M.painName(painAfter) +
        '). No Grit healed — relief is not repair.' +
        (painNow >= 3 && rel >= 2 ? ' Masking severe pain: exertion risks reopening the wound (GM call).' : '');
    } else if (action === 'mark') {
      var mk = M.mark(p); update = { 'system.props.stability': mk };
      msg = 'takes a Stability mark. Stability ' + M.num(p.stability) + ' → ' + mk + ' / ' + M.stabilityMax(p) + '.';
    } else if (action === 'recover') {
      var rc = M.recover(p); update = { 'system.props.stability': rc };
      msg = 'recovers Stability. ' + M.num(p.stability) + ' → ' + rc + ' / ' + M.stabilityMax(p) + '.';
    } else if (action === 'credits-up' || action === 'credits-down') {
      var craw = window.prompt(action === 'credits-up' ? 'Credits gained:' : 'Credits spent:', '');
      if (craw === null || craw === '') return;
      var camt = Number(craw);
      if (!Number.isFinite(camt) || camt < 0) { ui.notifications.warn('Enter a number 0 or higher.'); return; }
      if (action === 'credits-down' && camt > M.num(p.credits)) { ui.notifications.warn('Not enough credits: balance is ' + M.num(p.credits) + '.'); return; }
      var cr = M.credits(p, action === 'credits-up' ? camt : -camt);
      update = { 'system.props.credits': cr };
      msg = (action === 'credits-up' ? 'gains ' : 'spends ') + camt + ' credits. Balance ' + M.num(p.credits) + ' → ' + cr + '.';
    } else if (action === 'strain-up' || action === 'strain-down') {
      var delta = action === 'strain-up' ? 1 : -1;
      var st = M.strain(p, delta); update = { 'system.props.strain': st };
      msg = 'Strain ' + M.num(p.strain) + ' → ' + st + '.';
    }
    if (!update) return;
    await actor.update(update);
    chat(actor, msg);
  }
  // ---- Edit/lock slider (David, Dec 11, 2026) ----
  // Default LOCKED (play): portrait click = popout, fields disabled so
  // nothing is edited by accident; bar buttons and roll labels stay live.
  // UNLOCKED (Editing): fields enabled, portrait click falls through to
  // Foundry's file picker, Set Portrait button visible. State is per
  // actor for the browser session (survives sheet re-renders).
  window.__freelanceLockState = window.__freelanceLockState || {};
  window.__freelanceLockMath = {
    isLocked: function (state, id) { return !id || state[id] !== false; },
    toggle: function (state, id) { state[id] = !(state[id] !== false); return state[id]; },
    portraitAction: function (locked, shift) { return shift ? 'picker' : (locked ? 'popout' : 'picker'); }
  };
  function sheetLocked(sheet) {
    var actor = actorForSheet(sheet);
    return window.__freelanceLockMath.isLocked(window.__freelanceLockState, actor && actor.id);
  }
  // Inventory is exempt from the lock (David, Dec 11, 2026): adding gear
  // is play, not sheet editing. Slots/carried/installed fields stay live
  // locked; the lock guards core character fields + portrait mode only.
  function isInventoryField(el) {
    if (el.closest('.freelance-slot')) return true;
    if (el.closest('[data-tab="inventory"], [data-tab="bio"]')) return true;
    var node = el;
    for (var i = 0; i < 5 && node; i++) {
      var attrs = [node.name, node.id, node.dataset && (node.dataset.key || node.dataset.name || node.dataset.tab)]
        .filter(Boolean).join(' ');
      if (/(^|[\s._-])(slot_|inv_|bulk_|carried_|effective_body_adjust|inventory|credits|barter_notes|equip_|internals_|pump_|ssd_|memory_|soak_base|armor_base|weapon_|ammo_|bio_|pain_level|wound_tier|recovery_progress|days_recovering)/.test(attrs)) return true;
      node = node.parentElement;
    }
    return false;
  }
  function applyLock(sheet) {
    var locked = sheetLocked(sheet);
    sheet.classList.toggle('freelance-sheet-locked', locked);
    var toggle = sheet.querySelector('.freelance-lock-input');
    if (toggle && toggle.checked === locked) toggle.checked = !locked;
    var label = sheet.querySelector('.freelance-lock-label');
    var text = locked ? 'Locked' : 'Editing';
    if (label && label.textContent !== text) label.textContent = text;
    var setBtn = sheet.querySelector('.freelance-set-portrait');
    if (setBtn && setBtn.hidden === !locked) setBtn.hidden = locked;
    sheet.querySelectorAll('input, textarea, select').forEach(function (field) {
      if (field.closest('.freelance-bar-actions')) return;
      var disabled = locked && !isInventoryField(field);
      if (field.disabled !== disabled) field.disabled = disabled;
    });
    sheet.querySelectorAll('prose-mirror button.toggle').forEach(function (btn) {
      var disabled = locked && !isInventoryField(btn);
      if (btn.disabled !== disabled) btn.disabled = disabled;
    });
    sheet.querySelectorAll('[contenteditable]').forEach(function (el) {
      if (el.closest('.freelance-bar-actions') || isInventoryField(el)) return;
      if (locked && el.getAttribute('contenteditable') !== 'false') {
        el.dataset.flWasEditable = el.getAttribute('contenteditable');
        el.setAttribute('contenteditable', 'false');
      } else if (!locked && el.dataset.flWasEditable !== undefined) {
        el.setAttribute('contenteditable', el.dataset.flWasEditable);
        delete el.dataset.flWasEditable;
      }
    });
    return locked;
  }
  function openPortraitPicker(sheet) {
    var actor = actorForSheet(sheet);
    var profile = sheet.querySelector('.profile-img');
    try {
      var FP = (window.foundry && foundry.applications && foundry.applications.apps &&
        foundry.applications.apps.FilePicker && foundry.applications.apps.FilePicker.implementation) ||
        window.FilePicker;
      if (FP && actor) {
        new FP({
          type: 'image',
          current: actor.img || '',
          callback: function (path) {
            actor.update({ img: path, 'prototypeToken.texture.src': path });
          }
        }).render(true);
        return;
      }
    } catch (e) { console.warn('FreeLance portrait picker failed, falling back', e); }
    if (profile) profile.click();
  }
  function ensureBarActions() {
    document.querySelectorAll('.freelance-portrait-thumb').forEach(function (thumb) {
      if (isTemplateBuilder(thumb)) return;
      var sheet = freelanceSheet(thumb);
      if (!sheet) return;
      var existing = sheet.querySelector('.freelance-bar-actions');
      if (existing) {
        if (!existing.querySelector('.freelance-lock-toggle')) {
          var statusEl = existing.querySelector('.freelance-bulk-status');
          var frag = document.createElement('div');
          frag.innerHTML =
            '<button type="button" class="freelance-set-portrait" data-fl-action="set-portrait" hidden>Set Portrait</button>' +
            '<label class="freelance-lock-toggle"><input type="checkbox" class="freelance-lock-input">' +
            '<span class="freelance-lock-slider"></span><span class="freelance-lock-label">Locked</span></label>';
          while (frag.firstChild) existing.insertBefore(frag.firstChild, statusEl);
        }
        if (!existing.querySelector('[data-fl-action="equip"]')) {
          var eanchor = existing.querySelector('.freelance-set-portrait') || existing.querySelector('.freelance-bulk-status');
          var efrag = document.createElement('div');
          efrag.innerHTML = '<button type="button" data-fl-action="equip">Equip</button>' +
                        '<button type="button" data-fl-action="unequip">Unequip</button>' +
                        '<button type="button" data-fl-action="pump-dose">Pump Dose</button>' +
                        '<button type="button" data-fl-action="pump-refill">Refill Pump</button>' +
                        '<button type="button" data-fl-action="ssd-download">SSD Download</button>' +
                        '<button type="button" data-fl-action="ssd-delete">SSD Delete</button>' +
                        '<button type="button" data-fl-action="fire">Fire</button>' +
                        '<button type="button" data-fl-action="reload">Reload</button>' + '';
          while (efrag.firstChild) existing.insertBefore(efrag.firstChild, eanchor);
        }
        if (!existing.querySelector('[data-fl-action="fire"]')) {
          var fanchor = existing.querySelector('.freelance-set-portrait') || existing.querySelector('.freelance-bulk-status');
          var ffrag = document.createElement('div');
          ffrag.innerHTML = '<button type="button" data-fl-action="fire">Fire</button>' +
                        '<button type="button" data-fl-action="reload">Reload</button>';
          while (ffrag.firstChild) existing.insertBefore(ffrag.firstChild, fanchor);
        }
        if (!existing.querySelector('[data-fl-action="attack"]')) {
          var aanchor = existing.querySelector('.freelance-set-portrait') || existing.querySelector('.freelance-bulk-status');
          var afrag = document.createElement('div');
          afrag.innerHTML = '<button type="button" data-fl-action="attack">Attack Target</button>' +
            '<button type="button" data-fl-action="intimidate">Intimidate</button>';
          while (afrag.firstChild) existing.insertBefore(afrag.firstChild, aanchor);
        }
        if (!existing.querySelector('[data-fl-action="credits-up"]')) {
          var anchor = existing.querySelector('.freelance-set-portrait') || existing.querySelector('.freelance-bulk-status');
          var cfrag = document.createElement('div');
          cfrag.innerHTML = '<button type="button" data-fl-action="credits-up">Credits +</button>' +
            '<button type="button" data-fl-action="credits-down">Credits \u2212</button>';
          while (cfrag.firstChild) existing.insertBefore(cfrag.firstChild, anchor);
        }
        return;
      }
      var bar = document.createElement('div');
      bar.className = 'freelance-bar-actions';
      bar.innerHTML =
        '<button type="button" data-fl-action="damage">Apply Damage</button>' +
        '<button type="button" data-fl-action="heal">Heal Grit</button>' +
        '<button type="button" data-fl-action="recovery-day">Recovery Day</button>' +
        '<button type="button" data-fl-action="relieve-pain">Relieve Pain</button>' +
        '<button type="button" data-fl-action="mark">Stability Mark −1</button>' +
        '<button type="button" data-fl-action="recover">Recover +1</button>' +
        '<button type="button" data-fl-action="strain-up">Strain +1</button>' +
        '<button type="button" data-fl-action="strain-down">Strain −1</button>' +
        '<button type="button" data-fl-action="credits-up">Credits +</button>' +
        '<button type="button" data-fl-action="credits-down">Credits −</button>' +
        '<button type="button" data-fl-action="equip">Equip</button>' +
            '<button type="button" data-fl-action="unequip">Unequip</button>' +
            '<button type="button" data-fl-action="pump-dose">Pump Dose</button>' +
            '<button type="button" data-fl-action="pump-refill">Refill Pump</button>' +
            '<button type="button" data-fl-action="ssd-download">SSD Download</button>' +
            '<button type="button" data-fl-action="ssd-delete">SSD Delete</button>' +
        '<button type="button" data-fl-action="fire">Fire</button>' +
        '<button type="button" data-fl-action="reload">Reload</button>' +
        '<button type="button" data-fl-action="attack">Attack Target</button>' +
        '<button type="button" data-fl-action="intimidate">Intimidate</button>' +
        '<button type="button" class="freelance-set-portrait" data-fl-action="set-portrait" hidden>Set Portrait</button>' +
        '<label class="freelance-lock-toggle" title="Locked: play — portrait popout, core fields protected, inventory, bio and bar buttons live. Editing: fields and portrait picker open.">' +
        '<input type="checkbox" class="freelance-lock-input"><span class="freelance-lock-slider"></span>' +
        '<span class="freelance-lock-label">Locked</span></label>' +
        '<div class="freelance-bulk-status"></div>';
      sheet.insertBefore(bar, sheet.firstChild);
    });
    document.querySelectorAll('.freelance-bar-actions').forEach(function (bar) {
      var sheet = freelanceSheet(bar);
      var status = bar.querySelector('.freelance-bulk-status');
      if (!sheet || !status) return;
      applyLock(sheet);
      var actor = actorForSheet(sheet);
      if (!actor) { status.textContent = ''; return; }
      var p = (actor.system && actor.system.props) || {};
      var M = window.__freelanceBarMath;
      var used = M.bulkUsed(p), cap = M.capacity(p);
      var wound = M.woundTier(p);
      var text = 'Credits ' + M.num(p.credits) + ' · Carry Bulk ' + used + ' / ' + cap + ' · Weight ' + M.weightUsed(p) + ' lb' +
        (wound ? ' · Wound ' + M.tierName(wound) + ' · Pain ' + M.num(p.pain_level) + ' (' + M.painName(M.num(p.pain_level)) + ') · Recovery ' + M.num(p.recovery_progress) + ' toward next Grit' : '') +
        (used > cap ? ' — OVER CAPACITY: Trouble on Athletics/Reflex until you shed load.' : '');
      if (status.textContent !== text) status.textContent = text;
      status.classList.toggle('over', used > cap);
    });
  }
  document.addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest && ev.target.closest('.freelance-bar-actions button[data-fl-action]');
    if (!btn) return;
    ev.preventDefault(); ev.stopPropagation();
    var sheet = freelanceSheet(btn);
    if (!sheet) return;
    if (btn.dataset.flAction === 'set-portrait') openPortraitPicker(sheet);
    else if (btn.dataset.flAction === 'attack' || btn.dataset.flAction === 'intimidate') applyAttack(sheet, btn.dataset.flAction);
    else if (['equip','unequip','pump-dose','pump-refill','ssd-download','ssd-delete','fire','reload'].indexOf(btn.dataset.flAction) >= 0) applyEquip(sheet, btn.dataset.flAction);
    else applyBar(sheet, btn.dataset.flAction);
  }, true);
  document.addEventListener('change', function (ev) {
    var input = ev.target;
    if (!input || !input.classList || !input.classList.contains('freelance-lock-input')) return;
    var sheet = freelanceSheet(input);
    if (!sheet) return;
    var actor = actorForSheet(sheet);
    if (actor) window.__freelanceLockState[actor.id] = !input.checked;
    applyLock(sheet);
  }, true);

  // ---- Equip / install suite (David, Dec 11, 2026) ----
  // Carried -> apply: primary item tags its body slot (one per slot),
  // addons (goggles/comms/lamp) ride the primary. Unequip returns
  // primary + addons to Carried. Soak/Defense totals feed sheet props:
  // soak = soak_base + equip soak; armor = armor_base + equip Defense/5
  // (Defense formula is armor x5, so points land exactly).
  window.__freelanceEquipMath = {
    slots: ['head','neck','torso','arm_left','arm_right','hand_left','hand_right','leg_left','leg_right','foot_left','foot_right'],
    num: function (v, d) { var n = Number(v); return Number.isFinite(n) ? n : (d || 0); },
    parseLine: function (line) {
      var parts = String(line || '').split('|').map(function (s) { return s.trim(); });
      return { name: parts[0] || '', weight: this.num(parts[1]), bulk: this.num(parts[2]), raw: String(line || '').trim() };
    },
    guessSlot: function (name) {
      var n = String(name || '').toLowerCase();
      if (/helmet|hard hat|goggle|mask|respirator|ear|glasses|hood/.test(n)) return 'head';
      if (/neck|choker|collar|pendant/.test(n)) return 'neck';
      if (/boot|shoe/.test(n)) return /left/.test(n) ? 'foot_left' : 'foot_right';
      if (/glove|gauntlet/.test(n)) return /left/.test(n) ? 'hand_left' : 'hand_right';
      if (/leg|knee|shin|pants|greave/.test(n)) return /left/.test(n) ? 'leg_left' : 'leg_right';
      if (/arm|sleeve|bracer|elbow/.test(n)) return /left/.test(n) ? 'arm_left' : 'arm_right';
      return 'torso';
    },
    totals: function (p) {
      var soak = 0, defense = 0, self = this;
      this.slots.forEach(function (s) {
        if (p['slot_' + s]) { soak += self.num(p['slot_' + s + '_soak']); defense += self.num(p['slot_' + s + '_defense']); }
      });
      return { soak: soak, defense: defense };
    },
    applyTotals: function (p, update) {
      var merged = Object.assign({}, p);
      Object.keys(update).forEach(function (k) {
        if (k.indexOf('system.props.') === 0) merged[k.slice(13)] = update[k];
      });
      var t = this.totals(merged);
      update['system.props.equip_soak_total'] = t.soak;
      update['system.props.equip_defense_total'] = t.defense;
      update['system.props.soak'] = this.num(p.soak_base, this.num(p.soak)) + t.soak;
      update['system.props.armor'] = Math.round((this.num(p.armor_base, this.num(p.armor)) + t.defense / 5) * 100) / 100;
      return update;
    },
    equip: function (p, itemName, slot, soak, defense, addon) {
      var lines = String(p.inv_carried || '').split('\n').filter(function (l) { return l.trim(); });
      var idx = lines.findIndex(function (l) {
        return window.__freelanceEquipMath.parseLine(l).name.toLowerCase().includes(String(itemName).toLowerCase());
      });
      if (idx < 0) return { ok: false, reason: 'not-carried' };
      var parsed = this.parseLine(lines[idx]);
      var occupied = String(p['slot_' + slot] || '').trim();
      if (occupied && !addon) return { ok: false, reason: 'occupied', occupied: occupied };
      lines.splice(idx, 1);
      var update = { 'system.props.inv_carried': lines.join('\n'),
        'system.props.bulk_carried': Math.max(0, Math.round((this.num(p.bulk_carried) - parsed.bulk) * 10) / 10),
        'system.props.carried_weight': Math.max(0, Math.round((this.num(p.carried_weight) - parsed.weight) * 10) / 10) };
      if (addon) {
        var prev = String(p['slot_' + slot + '_addons'] || '').trim();
        update['system.props.slot_' + slot + '_addons'] = prev ? prev + ', ' + parsed.name : parsed.name;
        update['system.props.slot_' + slot + '_soak'] = this.num(p['slot_' + slot + '_soak']) + this.num(soak);
        update['system.props.slot_' + slot + '_defense'] = this.num(p['slot_' + slot + '_defense']) + this.num(defense);
        update['system.props.slot_' + slot + '_bulk'] = Math.round((this.num(p['slot_' + slot + '_bulk']) + parsed.bulk) * 10) / 10;
        update['system.props.slot_' + slot + '_weight'] = Math.round((this.num(p['slot_' + slot + '_weight']) + parsed.weight) * 10) / 10;
      } else {
        update['system.props.slot_' + slot] = parsed.name;
        update['system.props.slot_' + slot + '_worn'] = true;
        update['system.props.slot_' + slot + '_bulk'] = parsed.bulk;
        update['system.props.slot_' + slot + '_weight'] = parsed.weight;
        update['system.props.slot_' + slot + '_soak'] = this.num(soak);
        update['system.props.slot_' + slot + '_defense'] = this.num(defense);
        update['system.props.slot_' + slot + '_addons'] = '';
      }
      return { ok: true, name: parsed.name, addon: !!addon, update: this.applyTotals(p, update) };
    },
    unequip: function (p, slot) {
      var name = String(p['slot_' + slot] || '').trim();
      if (!name) return { ok: false, reason: 'empty' };
      var addons = String(p['slot_' + slot + '_addons'] || '').trim();
      var lines = String(p.inv_carried || '').split('\n').filter(function (l) { return l.trim(); });
      var bulk = this.num(p['slot_' + slot + '_bulk']), weight = this.num(p['slot_' + slot + '_weight']);
      lines.push(name + (addons ? ' (+ ' + addons + ')' : '') + ' | ' + weight + ' | ' + bulk);
      var update = { 'system.props.inv_carried': lines.join('\n'),
        'system.props.bulk_carried': Math.round((this.num(p.bulk_carried) + bulk) * 10) / 10,
        'system.props.carried_weight': Math.round((this.num(p.carried_weight) + weight) * 10) / 10 };
      update['system.props.slot_' + slot] = '';
      update['system.props.slot_' + slot + '_worn'] = false;
      update['system.props.slot_' + slot + '_bulk'] = 0;
      update['system.props.slot_' + slot + '_weight'] = 0;
      update['system.props.slot_' + slot + '_soak'] = 0;
      update['system.props.slot_' + slot + '_defense'] = 0;
      update['system.props.slot_' + slot + '_addons'] = '';
      return { ok: true, name: name, addons: addons, update: this.applyTotals(p, update) };
    },
    pumpDose: function (p) {
      var doses = this.num(p.pump_doses), cap = this.num(p.pump_capacity, 5) || 5;
      if (doses <= 0) return { ok: false, reason: 'empty', doses: 0, cap: cap };
      return { ok: true, doses: doses - 1, cap: cap,
        update: { 'system.props.pump_doses': doses - 1 } };
    },
    pumpRefill: function (p) {
      var cap = this.num(p.pump_capacity, 5) || 5;
      return { ok: true, doses: cap, cap: cap,
        update: { 'system.props.pump_doses': cap } };
    },
    ssdDownload: function (p, title, slots) {
      slots = Math.max(1, Math.floor(this.num(slots, 1)));
      var used = this.num(p.ssd_slots_used), total = this.num(p.ssd_slots_total);
      if (!total) return { ok: false, reason: 'no-ssd' };
      if (used + slots > total) return { ok: false, reason: 'full', used: used, total: total };
      var lines = String(p.ssd_loaded || '').split('\n').filter(function (l) { return l.trim(); });
      lines.push(title + ' | ' + slots + ' slot' + (slots > 1 ? 's' : ''));
      return { ok: true, used: used + slots, total: total,
        update: { 'system.props.ssd_loaded': lines.join('\n'),
                  'system.props.ssd_slots_used': used + slots } };
    },
    ssdDelete: function (p, title) {
      var lines = String(p.ssd_loaded || '').split('\n').filter(function (l) { return l.trim(); });
      var idx = lines.findIndex(function (l) { return l.toLowerCase().includes(String(title).toLowerCase()); });
      if (idx < 0) return { ok: false, reason: 'not-loaded' };
      var slots = Math.max(1, Math.floor(this.num((lines[idx].match(/\|\s*(\d+)\s*slots?/i) || [])[1])) || 1);
      var removed = lines.splice(idx, 1)[0];
      var used = Math.max(0, this.num(p.ssd_slots_used) - slots);
      return { ok: true, removed: removed, used: used,
        update: { 'system.props.ssd_loaded': lines.join('\n'),
                  'system.props.ssd_slots_used': used } };
    },
    // Ammo/fire economy (David, Dec 12, 2026): capacity breach/mag,
    // semi-auto two shots/turn, carbine one, reload one turn from
    // carried ammo (bag of 50). Empty fire is a click.
    fire: function (p) {
      var loaded = Math.max(0, Math.floor(this.num(p.weapon_loaded)));
      var rate = Math.max(1, Math.floor(this.num(p.weapon_shots_per_turn, 1)));
      if (loaded <= 0) return { ok: false, reason: 'empty-click', loaded: 0 };
      var shots = Math.min(rate, loaded);
      return { ok: true, shots: shots, loaded: loaded - shots,
        capacity: Math.floor(this.num(p.weapon_capacity)),
        update: { 'system.props.weapon_loaded': loaded - shots } };
    },
    reload: function (p) {
      var cap = Math.max(0, Math.floor(this.num(p.weapon_capacity)));
      var loaded = Math.max(0, Math.floor(this.num(p.weapon_loaded)));
      var carried = Math.max(0, Math.floor(this.num(p.ammo_carried)));
      if (!cap) return { ok: false, reason: 'no-capacity' };
      if (loaded >= cap) return { ok: false, reason: 'full', loaded: loaded, capacity: cap };
      if (carried <= 0) return { ok: false, reason: 'no-ammo', loaded: loaded, capacity: cap };
      var take = Math.min(cap - loaded, carried);
      return { ok: true, take: take, loaded: loaded + take, capacity: cap,
        carried: carried - take, turns: Math.max(1, Math.floor(this.num(p.weapon_reload_turns, 1))),
        update: { 'system.props.weapon_loaded': loaded + take,
                  'system.props.ammo_carried': carried - take } };
    }
  };
  async function applyEquip(sheet, action) {
    var actor = actorForSheet(sheet);
    if (!actor) { ui.notifications.warn('FreeLance: could not identify this sheet actor.'); return; }
    var p = (actor.system && actor.system.props) || {};
    var E = window.__freelanceEquipMath;
    var result = null, msg = '';
    if (action === 'equip') {
      var carried = String(p.inv_carried || '').split('\n').filter(function (l) { return l.trim(); });
      if (!carried.length) { ui.notifications.warn('Carried list is empty — pick the item up into Carried first.'); return; }
      var itemName = window.prompt('Equip which carried item?\n' + carried.join('\n'), E.parseLine(carried[0]).name);
      if (!itemName) return;
      var slot = window.prompt('Body slot (head, neck, torso, arm_left, arm_right, hand_left, hand_right, leg_left, leg_right, foot_left, foot_right):', E.guessSlot(itemName));
      if (!slot || E.slots.indexOf(slot.trim()) < 0) { ui.notifications.warn('Unknown slot.'); return; }
      slot = slot.trim();
      var soak = Number(window.prompt('Soak this item gives when worn:', '0')) || 0;
      var defense = Number(window.prompt('Defense + this item gives when worn:', '0')) || 0;
      result = E.equip(p, itemName, slot, soak, defense, false);
      if (!result.ok && result.reason === 'occupied') {
        if (!window.confirm(slot + ' already holds "' + result.occupied + '". Attach as an addon riding it (goggles/comms/lamp style)?')) return;
        result = E.equip(p, itemName, slot, soak, defense, true);
      }
      if (!result.ok) { ui.notifications.warn('Not in the Carried list: ' + itemName); return; }
      msg = (result.addon ? 'attaches ' : 'equips ') + result.name + ' (' + slot + (result.addon ? ' addon' : '') + '). Soak ' + result.update['system.props.soak'] + ', equip Defense +' + result.update['system.props.equip_defense_total'] + '.';
    } else if (action === 'unequip') {
      var worn = E.slots.filter(function (s) { return String(p['slot_' + s] || '').trim(); });
      if (!worn.length) { ui.notifications.warn('Nothing equipped.'); return; }
      var uslot = window.prompt('Unequip which slot?\n' + worn.map(function (s) { return s + ': ' + p['slot_' + s]; }).join('\n'), worn[0]);
      if (!uslot || E.slots.indexOf(uslot.trim()) < 0) return;
      result = E.unequip(p, uslot.trim());
      if (!result.ok) { ui.notifications.warn('That slot is empty.'); return; }
      msg = 'unequips ' + result.name + (result.addons ? ' (+ ' + result.addons + ')' : '') + ' back to Carried. Benefit ends.';
    } else if (action === 'pump-dose') {
      result = E.pumpDose(p);
      if (!result.ok) { ui.notifications.warn('Pump is empty — refill through the external port.'); return; }
      msg = 'triggers the ' + (p.pump_type || 'chem pump') + '. Doses ' + (result.doses + 1) + ' → ' + result.doses + ' / ' + result.cap + '.';
    } else if (action === 'pump-refill') {
      result = E.pumpRefill(p);
      msg = 'refills the ' + (p.pump_type || 'chem pump') + ' through the ' + (p.pump_port_location || 'external') + ' port. Doses → ' + result.doses + ' / ' + result.cap + '.';
    } else if (action === 'ssd-download') {
      var title = window.prompt('Download what to the internal SSD? (skill soft / language / memory / software — rented skill earns no Lessons)', '');
      if (!title) return;
      var slots = Number(window.prompt('SSD slots it takes:', '1')) || 1;
      result = E.ssdDownload(p, title, slots);
      if (!result.ok) { ui.notifications.warn(result.reason === 'no-ssd' ? 'No internal SSD installed (ssd_slots_total is 0).' : 'SSD full: ' + result.used + ' / ' + result.total + ' — delete something first.'); return; }
      msg = 'downloads "' + title + '" by cable. SSD ' + result.used + ' / ' + result.total + ' slots.';
    } else if (action === 'ssd-delete') {
      var dtitle = window.prompt('Delete what from the SSD?\n' + String(p.ssd_loaded || '(empty)'), '');
      if (!dtitle) return;
      result = E.ssdDelete(p, dtitle);
      if (!result.ok) { ui.notifications.warn('Not loaded: ' + dtitle); return; }
      msg = 'deletes "' + result.removed + '" from the SSD. Slots used → ' + result.used + '.';
    }
    else if (action === 'fire') {
      result = E.fire(p);
      if (!result.ok) { chat(actor, 'pulls the trigger on ' + (p.weapon_name || 'the weapon') + ' — CLICK. Empty. Claim the ammo, not just the rifle.'); return; }
      msg = 'fires ' + (p.weapon_name || 'the weapon') + ' — ' + result.shots + ' shot' + (result.shots > 1 ? 's' : '') + '. Loaded ' + (result.loaded + result.shots) + ' \u2192 ' + result.loaded + ' / ' + result.capacity + '.';
    } else if (action === 'reload') {
      result = E.reload(p);
      if (!result.ok) { ui.notifications.warn(result.reason === 'full' ? 'Already full: ' + result.loaded + ' / ' + result.capacity + '.' : result.reason === 'no-ammo' ? 'No carried ammo to reload from — bag of 50, claimed or traded.' : 'Set weapon capacity on the Inventory tab first.'); return; }
      msg = 'reloads ' + (p.weapon_name || 'the weapon') + ' (' + result.turns + ' turn). +' + result.take + ' rounds, loaded ' + result.loaded + ' / ' + result.capacity + ', ammo carried \u2192 ' + result.carried + '.';
    }
    if (!result || !result.update) return;
    await actor.update(result.update);
    chat(actor, msg);
  }

  // ---- Hide CSB embedded-items folder in Items sidebar ----
  window.__freelanceCsbFolderMath = {
    folderName: 'CSB - Embedded Items Folder - DO NOT RENAME OR REMOVE',
    isCsbFolderName: function (text) {
      return String(text || '').replace(/\s+/g, ' ').trim() === this.folderName;
    },
    shouldHide: function (worldId, showOverride) {
      return worldId === 'freelance-prototype' && !showOverride;
    }
  };
  window.__freelanceShowCsbFolder = false;
  try {
    window.__freelanceShowCsbFolder =
      window.localStorage && localStorage.getItem('freelance-show-csb-folder') === '1';
  } catch (e) { /* storage unavailable: stay hidden */ }
  window.__freelanceToggleCsbFolder = function (show) {
    window.__freelanceShowCsbFolder = !!show;
    hideCsbFolder();
    return window.__freelanceShowCsbFolder;
  };
  function hideCsbFolder() {
    var M = window.__freelanceCsbFolderMath;
    var worldId = window.game && game.world && game.world.id;
    var hide = M.shouldHide(worldId, window.__freelanceShowCsbFolder);
    // Items sidebar only — never compendium windows or other directories.
    document.querySelectorAll(
      '#items li.folder, #items .directory-item.folder, ' +
      '[data-tab="items"] li.folder, [data-tab="items"] .directory-item.folder'
    ).forEach(function (folderEl) {
      var header = folderEl.querySelector('.folder-header, header') || folderEl;
      var nameEl = header.querySelector('h3, h4, .name, .folder-name') || header;
      if (M.isCsbFolderName(nameEl.textContent) ||
          M.isCsbFolderName(header.textContent)) {
        folderEl.classList.toggle('freelance-hidden-csb-folder', hide);
      }
    });
  }

  var syncQueued = false;
  function queueSync() {
    if (syncQueued) return;
    syncQueued = true;
    requestAnimationFrame(function () { syncQueued = false; syncThumbs(); cleanTemplateDisplay(); ensureBarActions(); hideCsbFolder(); });
  }
  function startObserver() {
    if (!document.body) return;
    new MutationObserver(queueSync).observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['src']
    });
    syncThumbs();
    cleanTemplateDisplay();
    ensureBarActions();
    hideCsbFolder();
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', startObserver);
  else startObserver();

  // Locked: click thumbnail or large portrait -> 576x576 centered popout.
  // Unlocked (Editing) or shift-click: fall through to Foundry's file
  // picker on the large portrait. Template-builder never intercepted.
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    var hit = t.closest('.freelance-portrait-thumb, .profile-img');
    if (!hit) return;
    if (isTemplateBuilder(hit)) return;
    var sheet = freelanceSheet(hit);
    if (!sheet) return;
    if (window.__freelanceLockMath.portraitAction(sheetLocked(sheet), ev.shiftKey) === 'picker') {
      if (hit.classList.contains('freelance-portrait-thumb')) {
        ev.preventDefault(); ev.stopPropagation(); openPortraitPicker(sheet);
      }
      return;
    }
    var profile = sheet.querySelector('.profile-img');
    var src = (profile && profile.src) || hit.src;
    if (!src) return;
    ev.preventDefault(); ev.stopPropagation();
    window.__freelancePortraitPopout(src, (profile && profile.title) || hit.title || '');
  }, true);
})();
