import { useCallback, useEffect, useRef, useState } from 'react';
import type { DiaryEntry, DiaryData, GameState, Player } from './types';
import './App.css';

const CANVAS_W = 480;
const CANVAS_H = 270;
const CHARS_PER_PAGE = 120;
const keys: Record<string, boolean> = {};

const MAP_W = 3600;
const BOOK_SIZE = 18;

function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function stripTitle(text: string): string {
  return text.replace(/^#\s+.*\n?/g, '').trim();
}

function aabb(a: Player, bx: number, by: number, bw: number, bh?: number): boolean {
  const h = bh ?? bw;
  return (
    a.x < bx + bw && a.x + a.size > bx &&
    a.y < by + h && a.y + a.size > by
  );
}

function parseTitle(text: string): string {
  const m = text.match(/^#\s+(.+)/);
  return m ? m[1].trim() : '';
}

interface BookNode {
  entry: DiaryEntry;
  x: number;
  y: number;
  dateLabel: string;
  titleLabel: string;
}

const GROUND_TOP = 196;
const BEAM_END = 130;

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<Player>({
    x: 60, y: GROUND_TOP - 8, size: 8, speed: 2.5, color: '#ffa500', dir: 'right',
  });
  const wasOverlappingRef = useRef(false);
  const gameStateRef = useRef<GameState>('walking');
  const camRef = useRef(0);

  const [gameState, setGameState] = useState<GameState>('walking');
  const [books, setBooks] = useState<BookNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [promptEntry, setPromptEntry] = useState<DiaryEntry | null>(null);
  const [interactingEntry, setInteractingEntry] = useState<DiaryEntry | null>(null);
  const collidedBook = useRef<BookNode | null>(null);

  const pageStartRef = useRef(0);
  const pageEndRef = useRef(0);
  const fullTextRef = useRef('');
  const [displayText, setDisplayText] = useState('');
  const [fadeKey, setFadeKey] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const totalPagesRef = useRef(0);

  // load + layout books
  useEffect(() => {
    fetch('/riji.json')
      .then<DiaryData>((r) => r.json())
      .then((data) => {
        const sorted = data.entries.sort(
          (a, b) => new Date(a.creationDate).getTime() - new Date(b.creationDate).getTime(),
        );
        const gap = sorted.length > 1 ? (MAP_W - 120) / (sorted.length - 1) : 0;
        setBooks(sorted.map((e, i) => ({
          entry: e,
          x: 60 + i * gap,
          y: 50 + (i % 4) * 6,
          dateLabel: formatShortDate(e.creationDate),
          titleLabel: parseTitle(e.text) || formatDate(e.creationDate),
        })));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  // ---- close ----
  const closeDialog = useCallback(() => {
    wasOverlappingRef.current = true;
    gameStateRef.current = 'walking';
    setGameState('walking');
    setPromptEntry(null);
    setInteractingEntry(null);
    setDisplayText('');
    pageStartRef.current = 0;
    pageEndRef.current = 0;
    fullTextRef.current = '';
    setPageIndex(0);
    totalPagesRef.current = 0;
  }, []);

  // ---- enter reading mode from prompt ----
  const enterReading = useCallback(() => {
    if (!promptEntry) return;
    setInteractingEntry(promptEntry);
    setPromptEntry(null);
    showPage(promptEntry, 0);
  }, [promptEntry]);

  // ---- show a page instantly ----
  const showPage = useCallback((entry: DiaryEntry, start: number) => {
    const full = stripTitle(entry.text);
    if (!full) return;
    fullTextRef.current = full;
    totalPagesRef.current = Math.max(1, Math.ceil(full.length / CHARS_PER_PAGE));
    pageStartRef.current = start;
    pageEndRef.current = Math.min(start + CHARS_PER_PAGE, full.length);
    const text = full.slice(start, Math.min(start + CHARS_PER_PAGE, full.length));
    const hasMore = Math.min(start + CHARS_PER_PAGE, full.length) < full.length;
    setDisplayText(hasMore ? text + '……' : text);
    setPageIndex(Math.floor(start / CHARS_PER_PAGE));
    setFadeKey((k) => k + 1);
  }, []);

  // ---- prev / next ----
  const prevPage = useCallback(() => {
    if (!interactingEntry) return;
    const start = pageStartRef.current - CHARS_PER_PAGE;
    showPage(interactingEntry, Math.max(0, start));
  }, [interactingEntry, showPage]);

  const nextPage = useCallback(() => {
    if (!interactingEntry) return;
    if (pageEndRef.current >= fullTextRef.current.length) return;
    showPage(interactingEntry, pageEndRef.current);
  }, [interactingEntry, showPage]);

  // ---- keyboard ----
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      keys[key] = true;
      const interacting = gameStateRef.current === 'interacting';

      if ((key === ' ' || key === 'escape') && interacting) {
        e.preventDefault();
        closeDialog();
        keys[' '] = false; keys['escape'] = false;
        return;
      }
      if (key === 'arrowdown' && interacting) { e.preventDefault(); nextPage(); }
      if (key === 'arrowup' && interacting) { e.preventDefault(); prevPage(); }
    };
    const onUp = (e: KeyboardEvent) => { keys[e.key.toLowerCase()] = false; };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [closeDialog, nextPage, prevPage]);

  // ---- game loop ----
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;
    let rafId: number;

    const loop = () => {
      const p = playerRef.current;
      const interacting = gameStateRef.current === 'interacting';

      if (!interacting) {
        let dx = 0, dy = 0;
        if (keys['a'] || keys['arrowleft']) dx -= 1;
        if (keys['d'] || keys['arrowright']) dx += 1;
        if (keys['w'] || keys['arrowup']) dy -= 1;
        if (keys['s'] || keys['arrowdown']) dy += 1;
        if (dx && dy) { dx *= 0.707; dy *= 0.707; }

        p.x += dx * p.speed;
        p.y += dy * p.speed;
        p.x = Math.max(0, Math.min(MAP_W - p.size, p.x));
        p.y = Math.max(0, Math.min(CANVAS_H - p.size, p.y));
        camRef.current = Math.max(0, Math.min(p.x - CANVAS_W / 2, MAP_W - CANVAS_W));

        let hit: BookNode | null = null;
        for (const b of books) {
          const beamW = 8;
          const beamX = b.x + BOOK_SIZE / 2 - beamW / 2;
          const beamY = b.y + BOOK_SIZE;
          const beamH = BEAM_END - beamY;
          if (beamH > 0 && aabb(p, beamX, beamY, beamW, beamH)) { hit = b; break; }
        }
        if (hit && !wasOverlappingRef.current) {
          collidedBook.current = hit;
          wasOverlappingRef.current = true;
          gameStateRef.current = 'interacting';
          setGameState('interacting');
          setPromptEntry(hit.entry);
          setInteractingEntry(null);
        } else if (!hit) {
          wasOverlappingRef.current = false;
        }
      }

      // render starry sky + ground background
      const camX = camRef.current;
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      const GROUND_TOP = 196;

      // sky gradient (deep night) — top 70% of canvas
      const skyGrad = ctx.createLinearGradient(0, 0, 0, CANVAS_H);
      skyGrad.addColorStop(0, '#090714');
      skyGrad.addColorStop(0.35, '#0e0b22');
      skyGrad.addColorStop(0.6, '#120e2c');
      skyGrad.addColorStop(0.72, '#100d28');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, CANVAS_W, GROUND_TOP);

      // twinkling stars (slow parallax 0.15x)
      for (let i = 0; i < 70; i++) {
        const sx = (i * 137.5 + 47) % MAP_W;
        const sy = (i * 97.3 + 13) % (CANVAS_H * 0.45) + 4;
        const size = (i % 3) + 1;
        const twinkle = Math.sin(Date.now() / 1200 + i * 1.7) * 0.35 + 0.65;
        const screenX = sx - camX * 0.15;
        if (screenX > -size && screenX < CANVAS_W + size) {
          ctx.globalAlpha = twinkle * 0.55;
          ctx.fillStyle = i % 5 === 0 ? '#a090d0' : '#c8b8e8';
          ctx.fillRect(Math.floor(screenX), Math.floor(sy), size, size);
        }
      }
      ctx.globalAlpha = 1;

      // ---- distant horizon silhouette (parallax 0.35x) ----
      const hillSeed = 42;
      ctx.fillStyle = '#14102d';
      ctx.beginPath();
      ctx.moveTo(0, CANVAS_H);
      for (let x = -20; x <= CANVAS_W + 20; x += 4) {
        const wx = (x + camX * 0.35) % MAP_W;
        const h = 25 + Math.sin(wx * 0.012 + hillSeed) * 18 +
                     Math.sin(wx * 0.031 + hillSeed * 2) * 12 +
                     Math.sin(wx * 0.007 + hillSeed * 3) * 8;
        ctx.lineTo(x, GROUND_TOP - h);
      }
      ctx.lineTo(CANVAS_W + 20, CANVAS_H);
      ctx.closePath();
      ctx.fill();

      // closer hill layer (parallax 0.55x, darker)
      const hillSeed2 = 87;
      ctx.fillStyle = '#110e25';
      ctx.beginPath();
      ctx.moveTo(0, CANVAS_H);
      for (let x = -20; x <= CANVAS_W + 20; x += 4) {
        const wx = (x + camX * 0.55) % MAP_W;
        const h = 10 + Math.sin(wx * 0.018 + hillSeed2) * 14 +
                     Math.sin(wx * 0.045 + hillSeed2 * 1.5) * 8;
        ctx.lineTo(x, GROUND_TOP - 8 - h);
      }
      ctx.lineTo(CANVAS_W + 20, CANVAS_H);
      ctx.closePath();
      ctx.fill();

      // ---- deep ground gradient (from surface to abyss) ----
      const groundGrad = ctx.createLinearGradient(0, GROUND_TOP, 0, CANVAS_H);
      groundGrad.addColorStop(0, '#1c1742');
      groundGrad.addColorStop(0.06, '#181438');
      groundGrad.addColorStop(0.25, '#14102f');
      groundGrad.addColorStop(0.55, '#0d0a24');
      groundGrad.addColorStop(0.85, '#08061a');
      groundGrad.addColorStop(1, '#050310');
      ctx.fillStyle = groundGrad;
      ctx.fillRect(0, GROUND_TOP, CANVAS_W, CANVAS_H - GROUND_TOP);

      // surface dirt pixel texture
      const gOff = Math.floor(camX * 0.6) % 8;
      for (let x = -gOff; x < CANVAS_W; x += 4) {
        for (let y = 0; y < 10; y += 3) {
          if ((x * 13 + y * 7 + 3) % 17 > 10) {
            ctx.fillStyle = '#241e48';
            ctx.fillRect(x, GROUND_TOP + y, 3, 2);
          }
        }
      }
      // deeper scattered dark stones
      for (let i = 0; i < 30; i++) {
        const px = (i * 163 + 19) % MAP_W;
        const py = GROUND_TOP + 14 + (i * 13 + 7) % 65;
        const screenX = px - camX * 0.6;
        if (screenX > -3 && screenX < CANVAS_W + 3) {
          ctx.fillStyle = '#0f0c22';
          ctx.fillRect(Math.floor(screenX), Math.floor(py), 2, 2);
        }
      }
      // surface edge line
      ctx.strokeStyle = '#322a5a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, GROUND_TOP);
      ctx.lineTo(CANVAS_W, GROUND_TOP);
      ctx.stroke();

      const yearColors: Record<string, string> = {
        '2018': '#3a2a4a', '2019': '#2a3a4a', '2020': '#2a4a3a',
        '2021': '#4a3a2a', '2022': '#3a3a5a', '2023': '#4a2a3a',
        '2024': '#2a4a4a', '2025': '#3a2a5a', '2026': '#4a3a4a',
      };
      let lastYear = '';
      for (const b of books) {
        const year = b.dateLabel.slice(0, 4);
        if (year !== lastYear) {
          const sx = b.x - camX;
          if (sx > -50 && sx < CANVAS_W + 50) {
            ctx.fillStyle = yearColors[year] || '#3a3a4a';
            ctx.fillRect(sx - 2, CANVAS_H - 20, 4, 20);
            ctx.fillStyle = '#5a5a7a';
            ctx.font = '8px monospace';
            ctx.fillText(year, sx - 6, CANVAS_H - 24);
          }
          lastYear = year;
        }
      }

      // vertical scanning beams (book → above player head)
      const beamTime = Date.now() / 600;
      for (const b of books) {
        const sx = b.x - camX;
        if (sx < -50 || sx > CANVAS_W + 50) continue;
        const beamX = sx + BOOK_SIZE / 2 - 1;
        const beamTop = b.y + BOOK_SIZE;
        if (beamTop >= BEAM_END) continue;
        // faint static beam
        ctx.strokeStyle = 'rgba(80, 60, 160, 0.04)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 12]);
        ctx.beginPath();
        ctx.moveTo(beamX, beamTop);
        ctx.lineTo(beamX, BEAM_END);
        ctx.stroke();
        ctx.setLineDash([]);
        // scanning pulse dot along the beam
        const pulseY = beamTop + ((beamTime * 1.5) % (BEAM_END - beamTop));
        const pulseAlpha = Math.sin(Date.now() / 300 + b.x * 0.01) * 0.15 + 0.2;
        ctx.globalAlpha = pulseAlpha;
        ctx.fillStyle = '#7a5acc';
        ctx.fillRect(beamX - 2, Math.floor(pulseY) - 1, 5, 5);
        ctx.fillStyle = '#b090f0';
        ctx.fillRect(beamX - 1, Math.floor(pulseY), 3, 3);
        ctx.globalAlpha = 1;
      }

      for (const b of books) {
        const sx = b.x - camX;
        if (sx < -BOOK_SIZE - 130 || sx > CANVAS_W + 130) continue;

        // unique glowing backdrop per diary entry
        const entryIdx = books.indexOf(b);
        const hues = [270, 220, 190, 320, 250, 200, 300, 230, 280, 210]; // violet / blue / magenta
        const hue = hues[entryIdx % hues.length];
        const sat = 55 + (entryIdx % 5) * 5;
        const light = 25 + (entryIdx % 4) * 3;
        const glowSize = 30 + (entryIdx % 6);
        ctx.save();
        ctx.shadowColor = `hsla(${hue}, ${sat}%, 65%, 0.25)`;
        ctx.shadowBlur = 22;
        ctx.fillStyle = `hsla(${hue}, ${sat}%, ${light}%, 0.18)`;
        ctx.beginPath();
        ctx.arc(sx + BOOK_SIZE / 2, b.y + BOOK_SIZE / 2 - 2, glowSize, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowColor = `hsla(${hue}, ${sat}%, 75%, 0.12)`;
        ctx.shadowBlur = 35;
        ctx.fillStyle = `hsla(${hue}, ${sat + 10}%, ${light + 5}%, 0.08)`;
        ctx.beginPath();
        ctx.arc(sx + BOOK_SIZE / 2, b.y + BOOK_SIZE / 2 - 2, glowSize + 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // pulsing ring
        const ringPhase = Math.sin(Date.now() / 1400 + entryIdx * 0.9) * 0.2 + 0.8;
        ctx.strokeStyle = `hsla(${hue}, ${sat + 10}%, 65%, ${0.08 * ringPhase})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx + BOOK_SIZE / 2, b.y + BOOK_SIZE / 2 - 2, glowSize + 6 + ringPhase * 4, 0, Math.PI * 2);
        ctx.stroke();

        const tagW = 60;
        const tagX = sx + BOOK_SIZE / 2 - tagW / 2;
        ctx.fillStyle = 'rgba(10, 8, 20, 0.88)';
        ctx.fillRect(tagX, b.y + BOOK_SIZE + 3, tagW, 18);
        ctx.strokeStyle = '#3a3a5a';
        ctx.lineWidth = 1;
        ctx.strokeRect(tagX, b.y + BOOK_SIZE + 3, tagW, 18);

        const d = new Date(b.entry.creationDate);
        const md = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        ctx.fillStyle = '#6a6a8a';
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(md, sx + BOOK_SIZE / 2, b.y + BOOK_SIZE + 16);
        ctx.textAlign = 'left';

        ctx.fillStyle = '#d0c0f0';
        ctx.font = '15px monospace';
        const displayTitle = b.titleLabel.length > 6 ? b.titleLabel.slice(0, 6) + '…' : b.titleLabel;
        ctx.textAlign = 'center';
        ctx.fillText(displayTitle, sx + BOOK_SIZE / 2, b.y - 14);
        ctx.textAlign = 'left';

        ctx.font = '18px serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('📓', sx + BOOK_SIZE / 2, b.y + BOOK_SIZE + 1);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
      }

      const walkCycle = Math.floor(Date.now() / 250) % 4;
      const keysDown = keys['a'] || keys['d'] || keys['w'] || keys['s'] ||
                       keys['arrowleft'] || keys['arrowright'] || keys['arrowup'] || keys['arrowdown'];
      if (keys['a'] || keys['arrowleft']) p.dir = 'left';
      if (keys['d'] || keys['arrowright']) p.dir = 'right';
      const frame = keysDown ? walkCycle : 0;
      const bounceY = keysDown ? [0, -2, 0, 0][frame] : 0;
      const emojiX = p.x - camX + p.size / 2;
      const emojiY = p.y + p.size + 6 + bounceY;

      // walking dust trail
      if (keysDown) {
        const trailTime = Date.now() / 180;
        const trailX = emojiX + (p.dir === 'right' ? 4 : -10);
        for (let t = 0; t < 3; t++) {
          const life = (trailTime + t * 0.7) % 1;
          const tx = trailX + (Math.sin(Date.now() / 300 + t) * 3);
          const ty = emojiY - 4 + life * 6;
          ctx.globalAlpha = (1 - life) * 0.35;
          ctx.fillStyle = '#8a7ab0';
          ctx.fillRect(Math.floor(tx), Math.floor(ty), 2, 2);
          ctx.fillStyle = '#c8b8e8';
          ctx.fillRect(Math.floor(tx) + 1, Math.floor(ty) + 1, 1, 1);
        }
        ctx.globalAlpha = 1;
      }

      // running poof emoji trailing behind
      if (keysDown) {
        ctx.save();
        const poofX = emojiX + (p.dir === 'right' ? -14 : 18);
        const poofLife = Math.sin(Date.now() / 200) * 0.3 + 0.7;
        ctx.globalAlpha = poofLife * 0.6;
        ctx.font = '12px serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText('💨', poofX, emojiY + 2);
        ctx.restore();
      }

      ctx.save();
      ctx.translate(emojiX, emojiY);
      if (p.dir === 'right') ctx.scale(-1, 1);
      ctx.font = '20px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(keysDown ? ['🚶', '🏃', '🚶', '🏃'][frame] : '🚶', 0, 0);

      ctx.restore();

      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [books]);

  const hasMore = fullTextRef.current && pageEndRef.current < fullTextRef.current.length;
  const showPrompt = gameState === 'interacting' && promptEntry;
  const showReading = gameState === 'interacting' && interactingEntry;

  return (
    <div className="game-container">
      <canvas ref={canvasRef} width={CANVAS_W} height={CANVAS_H} className="game-canvas" />

      <div className={`ui-overlay ${gameState === 'walking' ? '' : 'hidden'}`}>
        <p className="overlay-hint">← → 移动 · 走近 📓 阅读</p>
      </div>

      {showPrompt && (
        <div className="prompt-overlay">
          <div className="prompt-dialog">
            <div className="prompt-header">
              <span className="prompt-icon">📖</span>
              <span className="prompt-date">{formatDate(promptEntry.creationDate)}</span>
              {promptEntry.location && (
                <span className="prompt-loc">{promptEntry.location.localityName}</span>
              )}
            </div>
            {parseTitle(promptEntry.text) && (
              <h3 className="prompt-title">{parseTitle(promptEntry.text)}</h3>
            )}
            <div className="prompt-actions">
              <button className="prompt-btn prompt-enter" onClick={enterReading}>📖 进入阅读</button>
              <button className="prompt-btn prompt-leave" onClick={closeDialog}>离开</button>
            </div>
          </div>
        </div>
      )}

      {showReading && (
        <div className="interact-overlay">
          <div className="interact-dialog">
            <div className="interact-header">
              <span className="interact-icon">📖</span>
              <span className="interact-date">{formatDate(interactingEntry.creationDate)}</span>
              {interactingEntry.location && (
                <span className="interact-loc">
                  {interactingEntry.location.localityName}
                  {interactingEntry.location.placeName ? ` · ${interactingEntry.location.placeName}` : ''}
                </span>
              )}
            </div>
            {parseTitle(interactingEntry.text) && (
              <h3 className="interact-title">{parseTitle(interactingEntry.text)}</h3>
            )}
            <div className="interact-body" key={fadeKey}>
              <p className="interact-text fade-in">
                {displayText}
              </p>
              {!hasMore && displayText && (
                <p className="interact-end">—— 全文完 ——</p>
              )}
              {!displayText && (
                <p className="interact-more">...</p>
              )}
            </div>
            {interactingEntry.weather && (
              <div className="interact-weather">
                {interactingEntry.weather.conditionsDescription} · {interactingEntry.weather.temperatureCelsius}°C
              </div>
            )}
            <div className="interact-footer">
              <div className="interact-nav">
                <span className="interact-page">{pageIndex + 1} / {totalPagesRef.current}</span>
                <div className="interact-nav-btns">
                  {pageIndex > 0 && <button className="nav-btn" onClick={prevPage}>↑ 上页</button>}
                  {hasMore && <button className="nav-btn" onClick={nextPage}>↓ 下页</button>}
                </div>
              </div>
              <div className="interact-close-row">
                <button className="close-btn" onClick={closeDialog}>✕ 关闭</button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
