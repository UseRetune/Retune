'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

const SAMPLE_LYRICSFILE = `version: '1.0'
metadata:
  title: 'Never Gonna Give You Up'
  artist: 'Smash Mouth'
  album: 'Never Gonna Give You Up'
  duration_ms: 178000
  instrumental: false
  language: 'en'
lines:
- text: 'We''re no strangers to love'
  start_ms: 1000
  end_ms: 4200
  words:
  - text: 'We''re '
    start_ms: 1000
    end_ms: 1500
  - text: 'no '
    start_ms: 1500
    end_ms: 1900
  - text: 'strangers '
    start_ms: 1900
    end_ms: 2800
  - text: 'to '
    start_ms: 2800
    end_ms: 3300
  - text: love
    start_ms: 3300
    end_ms: 4200
- text: 'You know the rules and so do I'
  start_ms: 4400
  end_ms: 8000
  words:
  - text: 'You '
    start_ms: 4400
    end_ms: 4800
  - text: 'know '
    start_ms: 4800
    end_ms: 5200
  - text: 'the '
    start_ms: 5200
    end_ms: 5600
  - text: 'rules '
    start_ms: 5600
    end_ms: 6200
  - text: 'and '
    start_ms: 6200
    end_ms: 6600
  - text: 'so '
    start_ms: 6600
    end_ms: 7000
  - text: 'do '
    start_ms: 7000
    end_ms: 7400
  - text: I
    start_ms: 7400
    end_ms: 8000
- text: 'A full commitment''s what I''m thinking of'
  start_ms: 8200
  end_ms: 12000
  words:
  - text: 'A '
    start_ms: 8200
    end_ms: 8500
  - text: 'full '
    start_ms: 8500
    end_ms: 9000
  - text: 'commitment''s '
    start_ms: 9000
    end_ms: 10000
  - text: 'what '
    start_ms: 10000
    end_ms: 10500
  - text: 'I''m '
    start_ms: 10500
    end_ms: 10900
  - text: 'thinking '
    start_ms: 10900
    end_ms: 11500
  - text: of
    start_ms: 11500
    end_ms: 12000
`;

function sampleProcessTree(rootPid) {
  const ps = `
    $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, WorkingSetSize
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add(${rootPid})
    $changed = $true
    while ($changed) {
      $changed = $false
      foreach ($p in $all) {
        if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) {
          [void]$ids.Add([int]$p.ProcessId)
          $changed = $true
        }
      }
    }
    $gmDed = @{}
    try {
      $c1 = Get-Counter '\\GPU Process Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue
      foreach ($s in $c1.CounterSamples) {
        if ($s.InstanceName -match 'pid_(\\d+)_') {
          $id = [int]$Matches[1]
          $gmDed[$id] = ($gmDed[$id] + ($s.CookedValue / 1MB))
        }
      }
    } catch {}
    $rows = @()
    foreach ($p in $all) {
      if ($ids.Contains([int]$p.ProcessId)) {
        $rows += [pscustomobject]@{
          pid = [int]$p.ProcessId
          name = $p.Name
          wsMb = [math]::Round($p.WorkingSetSize / 1MB, 1)
          gpuDedMb = [math]::Round(($gmDed[[int]$p.ProcessId] + 0), 1)
        }
      }
    }
    $rows | ConvertTo-Json -Compress
  `;
  try {
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 15000 }).trim();
    const arr = raw ? (Array.isArray(JSON.parse(raw)) ? JSON.parse(raw) : [JSON.parse(raw)]) : [];
    const totalWsMb = Number(arr.reduce((s, x) => s + (Number(x.wsMb) || 0), 0).toFixed(1));
    const retuneOnlyWsMb = Number(arr.filter((x) => !/^(powershell|conhost)\.exe$/i.test(x.name || '')).reduce((s, x) => s + (Number(x.wsMb) || 0), 0).toFixed(1));
    const totalGpuDedMb = Number(arr.reduce((s, x) => s + (Number(x.gpuDedMb) || 0), 0).toFixed(1));
    const neuralWorkers = arr.filter((x) => /retune-neural/i.test(x.name || ''));
    return { totalWsMb, retuneOnlyWsMb, totalGpuDedMb, procCount: arr.length, neuralWorkerCount: neuralWorkers.length, neuralWorkers, procs: arr };
  } catch (e) {
    return { totalWsMb: 0, totalGpuDedMb: 0, procCount: 0, neuralWorkerCount: -1, error: e.message };
  }
}

async function waitForTabReady(windowManager, appId, expr, maxTries = 45) {
  let tab = [...windowManager.tabViews.values()].find((x) => x.appId === appId);
  if (!tab) {
    try { windowManager.openTab(appId, { reuseExisting: true, activate: true }); } catch {}
  }
  for (let i = 0; i < maxTries; i++) {
    tab = [...windowManager.tabViews.values()].find((x) => x.appId === appId);
    if (tab?.view?.webContents && !tab.view.webContents.isDestroyed()) {
      const ok = await tab.view.webContents.executeJavaScript(expr).catch(() => false);
      if (ok) return tab;
    }
    await waitMs(450);
  }
  return tab;
}

async function saveShot(wc, filePath) {
  await wc.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))').catch(() => {});
  await waitMs(550);
  const img = await wc.capturePage();
  fs.writeFileSync(filePath, img.toPNG());
  const sz = img.getSize();
  return { file: path.basename(filePath), width: sz.width, height: sz.height, bytes: fs.statSync(filePath).size };
}

function readWavMono16k(wavPath, maxSec = 8) {
  const buf = fs.readFileSync(wavPath);
  let off = 12, sr = 48000, ch = 2, bits = 16, dataOff = -1, dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') { ch = buf.readUInt16LE(off + 10); sr = buf.readUInt32LE(off + 12); bits = buf.readUInt16LE(off + 22); }
    else if (id === 'data') { dataOff = off + 8; dataLen = Math.min(sz, buf.length - dataOff); break; }
    off += 8 + sz + (sz % 2);
  }
  const bps = bits / 8;
  const nFrames = Math.min(Math.floor(dataLen / (ch * bps)), Math.floor(sr * maxSec));
  const outLen = Math.floor(nFrames * (16000 / sr));
  const mono = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const idx = Math.min(nFrames - 1, Math.floor(i * (sr / 16000)));
    const base = dataOff + idx * ch * bps;
    const l = bits === 16 ? buf.readInt16LE(base) / 32768 : buf.readFloatLE(base);
    const r = ch > 1 ? (bits === 16 ? buf.readInt16LE(base + bps) / 32768 : buf.readFloatLE(base + bps)) : l;
    mono[i] = 0.5 * (l + r);
  }
  return mono;
}

module.exports = async function runFirstLightVerify(ctx) {
  const { app, windowManager, resonanceRuntime, miniPlayerManager } = ctx;
  const mode = process.env.RETUNE_FL_MODE || 'clean';
  const outPath = process.env.RETUNE_FL_OUT;
  const shotDir = process.env.RETUNE_FL_SHOTS;
  const wavPath = process.env.RETUNE_FL_WAV;

  const report = {
    generatedAt: new Date().toISOString(),
    mode,
    ok: false,
    screenshots: [],
    checks: {},
    resources: {}
  };

  try {
    await waitMs(1600);
    try {
      windowManager.shellWindow?.setSize?.(1440, 900);
      windowManager.shellWindow?.center?.();
    } catch {}

    const ytmTab = await waitForTabReady(
      windowManager,
      'youtube-music',
      'Boolean(window.__retuneLyricsSourceBridge && window.__retunePresentation && document.querySelector("#retune-sovereign-deck"))',
      50
    );
    const ytmWc = ytmTab?.view?.webContents;
    if (!ytmWc) throw new Error('YouTube Music tab failed to initialize');
    await waitMs(2000);

    if (mode === 'clean') {
      // 1. Capture YTM Browse
      report.screenshots.push(await saveShot(ytmWc, path.join(shotDir, 'ytm-browse.png')));

      // 2. Inject real LRCLIB Lyricsfile v1.0 word-synced payload (Zero AI!) and open Cinematic Stage
      const stageCheck = await ytmWc.executeJavaScript(`(async () => {
        const applied = window.__retuneLyricsSourceBridge.applySourcePayload({
          id: 3183699,
          trackName: 'Never Gonna Give You Up',
          artistName: 'Smash Mouth',
          hasWordSync: true,
          lyricsfile: ${JSON.stringify(SAMPLE_LYRICSFILE)},
          syncedLyrics: "[00:01.00] We're no strangers to love",
          label: 'LRCLIB #3183699',
          provenance: 'lrclib-lyricsfile'
        });
        window.__retunePresentation.toggleStage?.(true);
        await new Promise(r => setTimeout(r, 900));
        // Ensure Stage lyrics tab is active and Living Lyrics + sticky bar render
        document.querySelector('[data-stage-sec="lyrics"]')?.click?.();
        document.querySelector('[data-stage-preset="album"]')?.click?.();
        await new Promise(r => setTimeout(r, 700));
        const stage = document.getElementById('retune-cinematic-stage');
        const bar = stage?.querySelector('.rt-neural-lyrics-bar');
        const pill = bar?.querySelector('.rt-neural-lyrics-pill');
        const srcBtn = bar?.querySelector('.rt-lyrics-source-btn');
        const wordCount = stage?.querySelectorAll('.rt-living-word').length || 0;
        const barBtn = bar?.querySelector('.rt-neural-lyrics-btn');
        return {
          applied,
          stageOpen: Boolean(stage && !stage.classList.contains('hidden')),
          barPresent: Boolean(bar),
          barPillText: pill?.textContent || '',
          setupBtnHidden: !barBtn || getComputedStyle(barBtn).display === 'none',
          srcBtnPresent: Boolean(srcBtn),
          wordCount
        };
      })()`);
      report.checks.zeroAiStage = stageCheck;
      await waitMs(400);
      report.resources.zeroAiWordSync = sampleProcessTree(process.pid);
      report.checks.runtimeChildNull = !resonanceRuntime?.child;
      report.screenshots.push(await saveShot(ytmWc, path.join(shotDir, 'ytm-stage-lyrics.png')));

      // 2b. Verify non-destructive Word Sync Offset controls on Cinematic Stage (Zero AI!)
      const offsetCheck = await ytmWc.executeJavaScript(`(async () => {
        const bar = document.querySelector('#retune-cinematic-stage .rt-neural-lyrics-bar');
        const grp = bar?.querySelector('.rt-lyrics-offset-group');
        if (!grp) return { present: false };
        const clk = window.__retuneMediaClock;
        clk?.syncSnapshot?.({ trackKey: 'fl-off-test', status: 'paused', positionMs: 10000, durationMs: 180000, playbackRate: 1.0, explicitSeek: true });
        const baseShift = clk ? (clk.nowAudibleMs() - clk.nowRawMs()) : 0;
        const b100 = grp.querySelector('[data-offset-delta="-100"]');
        const b25 = grp.querySelector('[data-offset-delta="-25"]');
        const resetBtn = grp.querySelector('[data-offset-reset]');
        const readout = grp.querySelector('[data-offset-readout]');
        b100?.click?.();
        b25?.click?.();
        await new Promise(r => setTimeout(r, 250));
        // Re-sync paused position=10000 in case provider poll refreshed idle 0ms while verifying
        clk?.syncSnapshot?.({ trackKey: 'fl-off-test', status: 'paused', positionMs: 10000, durationMs: 180000, playbackRate: 1.0, explicitSeek: true });
        const shiftedShift = clk ? (clk.nowAudibleMs() - clk.nowRawMs()) : 0;
        const shiftedLabel = readout?.textContent || '';
        const shiftedVal = clk ? clk.lyricOffsetMs : 0;
        const canonicalSeek = clk ? clk.computeSeekTargetMs(10000) : 0;
        const ctx = window.__retuneLyricsOffset?.getContext?.() || {};
        const persisted = ctx.recordingKey && window.retuneApp?.lyricsOffsetGet
          ? (await window.retuneApp.lyricsOffsetGet(ctx.recordingKey, ctx.revisionHash))?.offsetMs
          : null;
        resetBtn?.click?.();
        await new Promise(r => setTimeout(r, 200));
        const resetVal = clk ? clk.lyricOffsetMs : -1;
        return {
          present: true,
          shiftedLabel,
          shiftedVal,
          audibleDeltaMs: Math.round(shiftedShift - baseShift),
          canonicalSeek,
          persisted,
          resetVal
        };
      })()`);
      report.checks.stageOffsetControl = offsetCheck;

      // 3. Click Customize button and verify popover renders strictly ABOVE sticky Word Sync bar via elementsFromPoint!
      const overlayCheck = await ytmWc.executeJavaScript(`(async () => {
        const custBtn = document.getElementById('rt-stage-customize-btn');
        custBtn?.click?.();
        await new Promise(r => setTimeout(r, 250));
        const pop = document.getElementById('rt-stage-customize-popover');
        const bar = document.querySelector('#retune-cinematic-stage .rt-neural-lyrics-bar');
        if (!pop || pop.classList.contains('hidden')) return { open: false };
        const pr = pop.getBoundingClientRect();
        const br = bar ? bar.getBoundingClientRect() : null;
        const inOverlayRoot = Boolean(pop.closest('#retune-overlay-root'));
        // Sample grid across popover including any intersection with sticky bar
        let total = 0, popOnTop = 0, barCutThrough = 0, overlapSamples = 0;
        for (let fx of [0.15, 0.5, 0.85]) {
          for (let fy of [0.15, 0.5, 0.85]) {
            const x = pr.left + pr.width * fx;
            const y = pr.top + pr.height * fy;
            const stack = document.elementsFromPoint(x, y);
            const popIdx = stack.findIndex(e => e === pop || pop.contains(e));
            const barIdx = bar ? stack.findIndex(e => e === bar || bar.contains(e)) : -1;
            total++;
            if (popIdx === 0) popOnTop++;
            if (barIdx >= 0) {
              overlapSamples++;
              if (popIdx < 0 || barIdx < popIdx) barCutThrough++;
            }
          }
        }
        return {
          open: true,
          inOverlayRoot,
          popRect: { x: Math.round(pr.left), y: Math.round(pr.top), w: Math.round(pr.width), h: Math.round(pr.height) },
          barRect: br ? { x: Math.round(br.left), y: Math.round(br.top), w: Math.round(br.width), h: Math.round(br.height) } : null,
          total, popOnTop, overlapSamples, barCutThrough
        };
      })()`);
      report.checks.stageCustomizeOverlay = overlayCheck;
      report.screenshots.push(await saveShot(ytmWc, path.join(shotDir, 'stage-customize-overlay.png')));

      // Dismiss Customize popover via Escape
      await ytmWc.executeJavaScript(`(() => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      })()`);
      await waitMs(200);

      // 4. Open first-class Lyrics Source Selector directly from Stage sticky bar
      const selectorCheck = await ytmWc.executeJavaScript(`(async () => {
        const srcBtn = document.querySelector('#retune-cinematic-stage .rt-lyrics-source-btn');
        srcBtn?.click?.();
        await new Promise(r => setTimeout(r, 400));
        const ov = document.getElementById('retune-lyrics-source-overlay');
        if (!ov) return { open: false };
        const inp = ov.querySelector('.rt-lss-input');
        const btn = ov.querySelector('.rt-lss-btn.is-primary');
        if (inp && btn) {
          inp.value = 'Never Gonna Give You Up';
          inp.dispatchEvent(new Event('input', { bubbles: true }));
          btn.click();
          for (let i = 0; i < 24; i++) {
            await new Promise(r => setTimeout(r, 350));
            if (ov.querySelectorAll('.rt-lss-card').length > 0) break;
          }
        }
        const cards = ov.querySelectorAll('.rt-lss-card').length;
        const wordBadges = ov.querySelectorAll('.rt-lss-badge.is-word').length;
        const lineBadges = ov.querySelectorAll('.rt-lss-badge.is-line').length;
        const ovZ = Number(getComputedStyle(ov).zIndex) || 0;
        return { open: true, ovZ, cards, wordBadges, lineBadges };
      })()`);
      report.checks.lyricsSourceSelector = selectorCheck;
      report.screenshots.push(await saveShot(ytmWc, path.join(shotDir, 'lyrics-source-selector.png')));

      // Close selector & verify Mini Player source button exists
      await ytmWc.executeJavaScript(`window.__retuneLyricsSourceSelector?.close?.();`);
      const miniHtml = fs.readFileSync(path.join(path.dirname(require.resolve('../src/desktop/mini-player.html')), 'mini-player.html'), 'utf8');
      report.checks.miniPlayerSourceBtnInMarkup = miniHtml.includes('id="mini-lyrics-source-btn"');
      report.checks.miniPlayerOffsetInMarkup = miniHtml.includes('id="mini-lyrics-offset-group"');

      // 5. Switch to regular YouTube and open Video Studio
      windowManager.openTab('youtube', { activate: true, url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
      const ytTab = await waitForTabReady(
        windowManager,
        'youtube',
        'Boolean(window.__retuneYouTubeExperience && document.getElementById("retune-yt-action-pill"))',
        55
      );
      const ytWc = ytTab?.view?.webContents;
      if (ytWc) {
        const ytCheck = await ytWc.executeJavaScript(`(async () => {
          const studioBtn = Array.from(document.querySelectorAll('#retune-yt-action-pill button')).find(b => /studio/i.test(b.textContent || ''));
          studioBtn?.click?.();
          await new Promise(r => setTimeout(r, 900));
          const panel = document.getElementById('retune-yt-studio-panel');
          const srcBtn = panel?.querySelector('.rt-lyrics-source-btn');
          const offGrp = panel?.querySelector('.rt-lyrics-offset-group');
          const player = document.getElementById('movie_player');
          const r = player?.getBoundingClientRect();
          return {
            panelOpen: Boolean(panel && !panel.classList.contains('is-hidden')),
            srcBtnPresent: Boolean(srcBtn),
            offsetPresent: Boolean(offGrp),
            playerW: r ? Math.round(r.width) : 0,
            playerH: r ? Math.round(r.height) : 0
          };
        })()`);
        report.checks.youtubeStudio = ytCheck;
        report.screenshots.push(await saveShot(ytWc, path.join(shotDir, 'youtube-studio.png')));
      }

      report.ok = Boolean(
        report.checks.zeroAiStage?.barPillText?.includes('No AI')
        && report.checks.zeroAiStage?.wordCount > 0
        && report.checks.zeroAiStage?.setupBtnHidden
        && report.resources.zeroAiWordSync?.neuralWorkerCount === 0
        && report.checks.stageCustomizeOverlay?.open
        && report.checks.stageCustomizeOverlay?.inOverlayRoot
        && report.checks.stageCustomizeOverlay?.barCutThrough === 0
        && report.checks.stageCustomizeOverlay?.popOnTop === report.checks.stageCustomizeOverlay?.total
        && report.checks.lyricsSourceSelector?.open
        && report.checks.lyricsSourceSelector?.cards > 0
        && report.checks.stageOffsetControl?.present
        && report.checks.stageOffsetControl?.shiftedVal === -125
        && report.checks.stageOffsetControl?.audibleDeltaMs === 125
        && report.checks.stageOffsetControl?.canonicalSeek === 10000
        && report.checks.stageOffsetControl?.persisted === -125
        && report.checks.stageOffsetControl?.resetVal === 0
        && report.checks.miniPlayerOffsetInMarkup
        && report.checks.youtubeStudio?.srcBtnPresent
        && report.checks.youtubeStudio?.offsetPresent
      );
    } else {
      // Pass B: Migrated owner-style AppData — measure Neural Word Sync overhead vs Pass A Zero-AI
      const hw = resonanceRuntime?.lastHardware || ctx.resonanceModelManager?.detectHardware?.() || null;
      const alignerModel = ctx.resonanceModelManager?.getModelById?.('wav2vec2-base-960h') || null;
      report.checks.migratedAlignerInstalled = Boolean(alignerModel?.installed);
      report.checks.hardwareDefaultBackend = hw?.defaultBackend || 'unavailable';
      if (alignerModel?.installed && wavPath && fs.existsSync(wavPath)) {
        const mono = readWavMono16k(wavPath, 8);
        const t0 = Date.now();
        try {
          const res = await resonanceRuntime.alignPcm({
            mono,
            sampleRate: 16000,
            lines: [
              { id: 'l1', startMs: 500, endMs: 4000, text: 'Falling star in the night sky' }
            ],
            modelPath: alignerModel.installedPath
          });
          report.checks.neuralAlignOk = Boolean(res?.ok !== false);
          report.checks.neuralAlignBackend = res?.backend || '';
          report.checks.neuralAlignMs = Date.now() - t0;
        } catch (err) {
          report.checks.neuralAlignError = err?.message || String(err);
        }
        await waitMs(400);
        report.resources.neuralWordSync = sampleProcessTree(process.pid);
      } else {
        report.resources.neuralWordSync = sampleProcessTree(process.pid);
      }
      report.ok = Boolean(report.checks.migratedAlignerInstalled);
    }
  } catch (err) {
    report.error = err?.stack || err?.message || String(err);
    report.ok = false;
  } finally {
    try { fs.writeFileSync(outPath, JSON.stringify(report, null, 2)); } catch {}
    try { resonanceRuntime?.shutdownSync?.(); } catch {}
    try { miniPlayerManager?.dispose?.(); } catch {}
    setTimeout(() => app.exit(report.ok ? 0 : 1), 300);
  }
};
