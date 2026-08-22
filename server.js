import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { execSync } from 'child_process';
import { resolveCaseInsensitive } from './resolve-case.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Self-healing check: Ensure heavy binaries (.wasm and .swf) are never truncated on container restarts
function verifyAndRestoreAssets() {
  const wasmPath = path.join(__dirname, 'ruffle-local', 'feca7480b72231b1c586.wasm');
  const pcMbPath = path.join(__dirname, 'PC', 'models', 'Motherboard.swf');
  const laptopTopPath = path.join(__dirname, 'LAPTOP', 'models', 'TopLayer.swf');

  const wasmNeedsRestore = !fs.existsSync(wasmPath) || fs.statSync(wasmPath).size < 10000000;
  const pcNeedsRestore = !fs.existsSync(pcMbPath) || fs.statSync(pcMbPath).size < 10000000;
  const laptopNeedsRestore = !fs.existsSync(laptopTopPath) || fs.statSync(laptopTopPath).size < 1000000;

  if (wasmNeedsRestore || pcNeedsRestore || laptopNeedsRestore) {
    console.log('[Self-Healing] Detected missing or truncated assets. Pulling full binaries from repository...');
    try {
      execSync('rm -rf /tmp/cisco-repo-sync && git clone --depth 1 https://github.com/AbdeslamEzzaghi/cisco /tmp/cisco-repo-sync', { stdio: 'inherit' });
      if (wasmNeedsRestore) {
        execSync(`cp -rf /tmp/cisco-repo-sync/ruffle-local/* "${path.join(__dirname, 'ruffle-local')}/"`, { stdio: 'inherit' });
      }
      if (pcNeedsRestore) {
        execSync(`cp -rf /tmp/cisco-repo-sync/PC/* "${path.join(__dirname, 'PC')}/"`, { stdio: 'inherit' });
      }
      if (laptopNeedsRestore) {
        execSync(`cp -rf /tmp/cisco-repo-sync/LAPTOP/* "${path.join(__dirname, 'LAPTOP')}/"`, { stdio: 'inherit' });
      }
      console.log('[Self-Healing] Assets successfully restored.');
    } catch (err) {
      console.error('[Self-Healing] Error restoring assets:', err);
    }
  } else {
    console.log('[Self-Healing] All large binary assets verified intact.');
  }
}

verifyAndRestoreAssets();

const app = express();
const PORT = 3000;

// Case-insensitive middleware
app.use((req, res, next) => {
  if (req.method === 'GET') {
    const reqPath = decodeURIComponent(req.path);
    const fullPath = path.join(__dirname, reqPath);
    
    if (!fs.existsSync(fullPath)) {
      const resolvedPath = resolveCaseInsensitive(fullPath);
      if (resolvedPath) {
        const newReqPath = resolvedPath.substring(__dirname.length).replace(/\\/g, '/');
        const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
        parsedUrl.pathname = newReqPath;
        req.url = parsedUrl.pathname + parsedUrl.search;
      }
    }
  }
  next();
});

let serverActiveLang = 'es';

// Language API endpoint
app.get('/api/set-language/:lang', (req, res) => {
  const lang = req.params.lang.toLowerCase();
  if (['es', 'en', 'fr'].includes(lang)) {
    serverActiveLang = lang;
    res.cookie('lang', lang, { path: '/', maxAge: 31536000, sameSite: 'lax' });
    return res.json({ success: true, lang });
  }
  res.status(400).json({ error: 'Invalid language' });
});

// Helper to sanitize non-ASCII accented characters so Flash MX embedded fonts render all words without dropping characters
function sanitizeForFlash(xmlString) {
  const map = {
    'é': 'e', 'è': 'e', 'ê': 'e', 'ë': 'e', 'É': 'E', 'È': 'E', 'Ê': 'E', 'Ë': 'E',
    'à': 'a', 'â': 'a', 'ä': 'a', 'À': 'A', 'Â': 'A', 'Ä': 'A',
    'î': 'i', 'ï': 'i', 'í': 'i', 'Î': 'I', 'Ï': 'I', 'Í': 'I',
    'ô': 'o', 'ö': 'o', 'ó': 'o', 'Ô': 'O', 'Ö': 'O', 'Ó': 'O',
    'ù': 'u', 'û': 'u', 'ü': 'u', 'ú': 'u', 'Ù': 'U', 'Û': 'U', 'Ü': 'U', 'Ú': 'U',
    'ç': 'c', 'Ç': 'C',
    'ñ': 'n', 'Ñ': 'N',
    'œ': 'oe', 'Œ': 'OE', 'æ': 'ae', 'Æ': 'AE',
    '’': "'", '‘': "'", '“': '"', '”': '"', '«': '"', '»': '"'
  };
  return xmlString.replace(/[éèêëÉÈÊËàâäÀÂÄîïíÎÏÍôöóÔÖÓùûüúÙÛÜÚçÇñÑœŒæÆ’‘“”«»]/g, m => map[m] || m);
}

// Dynamic localization middleware for essentials.xml and other localized XMLs
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') {
    const lowerPath = req.path.toLowerCase();
    
    // Check if the request is for essentials.xml or essentials_*.xml
    const matchXml = lowerPath.match(/\/(pc|laptop)\/(essentials(?:_([a-z]{2}))?\.xml)/i);
    if (matchXml) {
      const folder = matchXml[1].toUpperCase();
      let explicitLang = matchXml[3] ? matchXml[3].toLowerCase() : null;
      
      let lang = explicitLang;
      if (!lang || !['es', 'en', 'fr'].includes(lang)) {
        // 1. Check query parameter ?lang=
        if (req.query.lang && ['es', 'en', 'fr'].includes(req.query.lang.toLowerCase())) {
          lang = req.query.lang.toLowerCase();
        }
        // 2. Check x-lang header
        else if (req.headers['x-lang'] && ['es', 'en', 'fr'].includes(String(req.headers['x-lang']).toLowerCase())) {
          lang = String(req.headers['x-lang']).toLowerCase();
        }
        // 3. Check Cookie header
        else if (req.headers.cookie) {
          const match = req.headers.cookie.match(/(?:^|;\s*)lang=([a-zA-Z]+)/);
          if (match && ['es', 'en', 'fr'].includes(match[1].toLowerCase())) {
            lang = match[1].toLowerCase();
          }
        }
        // 4. Check Referer header for lang parameter
        if (!lang && req.headers.referer) {
          try {
            const refUrl = new URL(req.headers.referer);
            const refLang = refUrl.searchParams.get('lang');
            if (refLang && ['es', 'en', 'fr'].includes(refLang.toLowerCase())) {
              lang = refLang.toLowerCase();
            }
          } catch (e) {}
        }
        // 5. Fallback to serverActiveLang
        if (!lang) {
          lang = serverActiveLang || 'es';
        }
      }

      const localizedXmlPath = path.join(__dirname, folder, `essentials_${lang}.xml`);
      if (fs.existsSync(localizedXmlPath)) {
        const rawContent = fs.readFileSync(localizedXmlPath, 'utf8');
        const cleanContent = sanitizeForFlash(rawContent);
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        return res.send(cleanContent);
      }
    }
  }
  next();
});

// Serve static files with proper MIME types
app.use(express.static(__dirname, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.wasm')) {
      res.setHeader('Content-Type', 'application/wasm');
    } else if (filePath.endsWith('.swf')) {
      res.setHeader('Content-Type', 'application/x-shockwave-flash');
    } else if (filePath.endsWith('.xml')) {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, max-age=0');
    }
  }
}));

// Fallback: Return index.html for page routes, but 404 for missing static assets
app.get('*', (req, res) => {
  const ext = path.extname(req.path).toLowerCase();
  const staticAssetExtensions = ['.wasm', '.swf', '.js', '.png', '.jpg', '.jpeg', '.gif', '.xml', '.flv', '.css', '.map', '.ico'];
  
  if (staticAssetExtensions.includes(ext)) {
    return res.status(404).send('Asset not found');
  }
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});
