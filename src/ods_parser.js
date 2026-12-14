/**
 * Steam Badge Tools — Native ODS Multi-Column Parser (Exact Column Structure & Dynamic Section Detection)
 */

const SBT_ODS = (() => {
  'use strict';

  // Encabezados de sección exactos para la Columna 11 (L)
  const SECTION_HEADERS_COL11 = {
    'rockstar': 'Rockstar',
    'rockstar games': 'Rockstar',
    'battle.net': 'Battle.net',
    'battlenet': 'Battle.net',
    'blizzard': 'Battle.net',
    'meta rv': 'Meta',
    'meta': 'Meta',
    'oculus': 'Meta',
    'ea': 'EA',
    'ea app': 'EA',
    'origin': 'EA',
    'ubisoft': 'Ubisoft',
    'uplay': 'Ubisoft',
    'ubisoft connect': 'Ubisoft',
    'amazon games': 'Amazon',
    'amazon': 'Amazon',
    'prime gaming': 'Amazon'
  };

  // Encabezados de sección exactos para la Columna 15 (P)
  const SECTION_HEADERS_COL15 = {
    'indiegala': 'Indiegala',
    'gog': 'GOG',
    'gog.com': 'GOG',
    'gog galaxy': 'GOG'
  };

  /**
   * Normalizador robusto de títulos de videojuegos:
   * - Elimina acentos y diacríticos.
   * - Expande siglas universales (GTA -> grand theft auto, COD -> call of duty, etc.).
   * - Unifica números romanos básicos (V -> 5, IV -> 4, etc.) omitiendo la primera palabra.
   * - Suprime palabras de versión, remaster o edición (Enhanced, Definitive, Remastered, GOTY, Deluxe...).
   * - Quita artículos iniciales (the, a, el, la...).
   */
  function normalizeTitle(str) {
    if (!str) return '';
    let text = String(str).toLowerCase();

    // 1. Quitar acentos
    text = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    // 2. Limpiar caracteres de puntuación y símbolos
    text = text.replace(/[®™©:’'.,\-!?_#+/\\()\[\]{}|~*]/g, ' ');

    // 3. Expandir acrónimos habituales
    text = text.replace(/\bgta\s*([0-9ivx]+)?\b/gi, (m, num) => {
      return 'grand theft auto ' + (num || '');
    });
    text = text.replace(/\bcod\b/gi, 'call of duty');
    text = text.replace(/\bteso\b/gi, 'the elder scrolls online');
    text = text.replace(/\bswtor\b/gi, 'star wars the old republic');

    // 4. Normalizar números romanos comunes en títulos (omitiendo la primera palabra, ej. "V Rising")
    text = text.trim();
    const words = text.split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      if (words[i] === 'vi') words[i] = '6';
      else if (words[i] === 'v') words[i] = '5';
      else if (words[i] === 'iv') words[i] = '4';
      else if (words[i] === 'iii') words[i] = '3';
      else if (words[i] === 'ii') words[i] = '2';
    }
    text = words.join(' ');

    // 5. Eliminar sufijos comerciales, de reedición o subtítulos de versión
    const noiseWords = [
      'enhanced edition', 'enhanced', 'definitive edition', 'definitive',
      'remastered edition', 'remastered', 'remake', 'goty edition', 'goty',
      'game of the year edition', 'game of the year', 'deluxe edition', 'deluxe',
      'collector s edition', 'collectors edition', 'standard edition', 'digital deluxe edition',
      'ultimate edition', 'complete edition', 'complete collection', 'anniversary edition',
      'special edition', 'premium edition', 'legacy edition', 'gold edition',
      'director s cut', 'directors cut'
    ];

    for (const noise of noiseWords) {
      const regex = new RegExp('\\b' + noise + '\\b', 'gi');
      text = text.replace(regex, ' ');
    }

    // 6. Quitar artículos iniciales que suelen faltar o variar
    text = text.replace(/^(the|a|an|el|la|los|las)\s+/i, '');

    return text.replace(/\s+/g, ' ').trim();
  }

  function isStatCell(text) {
    if (!text) return true;
    const lower = text.toLowerCase().trim();
    return /^[0-9]+(\s*juegos)?$/i.test(lower) || lower === 'objetivo' || lower === 'total' || lower === 'pc' || lower === 'xbox';
  }

  async function parseODSBuffer(arrayBuffer) {
    const xmlString = await extractContentXmlFromZip(arrayBuffer);
    if (!xmlString) throw new Error('content.xml not found in .ods file');

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, 'application/xml');
    const tables = doc.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'table');

    const gamesMap = {};
    let totalEntries = 0;

    function addGameToMap(rawTitle, platform) {
      const clean = normalizeTitle(rawTitle);
      if (clean.length < 2) return;

      if (!gamesMap[clean]) {
        gamesMap[clean] = {
          originalTitles: new Set(),
          platforms: new Set()
        };
      }

      gamesMap[clean].originalTitles.add(rawTitle);
      gamesMap[clean].platforms.add(platform);
      totalEntries++;
    }

    for (const table of tables) {
      const rowNodes = table.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'table-row');
      let currentCalcRow = 1;

      // Estado dinámico de las secciones multi-plataforma:
      // Columna 11 (L) inicia tras las estadísticas cuando aparece su primer encabezado ('Rockstar')
      let activePlat11 = null;
      // Columna 15 (P) inicia en 'Indiegala' y cambia a 'GOG' cuando encuentra el encabezado 'GOG'
      let activePlat15 = 'Indiegala';

      for (let r = 0; r < rowNodes.length; r++) {
        const rowEl = rowNodes[r];
        const rowsRepeated = parseInt(
          rowEl.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'number-rows-repeated') || '1',
          10
        );

        // Extraer hasta 20 columnas para cubrir la columna 15 (P)
        const cells = extractRowCells(rowEl, 20);
        const isRowEmpty = cells.every(c => !c);

        if (!isRowEmpty) {
          const repeatLimit = Math.min(rowsRepeated, 50);
          for (let repeatIdx = 0; repeatIdx < repeatLimit; repeatIdx++) {
            const actualRowNumber = currentCalcRow + repeatIdx;

            // 1. Columna 0 (A): Xbox
            const c0 = (cells[0] || '').trim();
            if (c0 && c0.toLowerCase() !== 'xbox' && !isStatCell(c0)) {
              addGameToMap(c0, 'Xbox');
            }

            // 2. Columna 4 (E): Steam
            const c4 = (cells[4] || '').trim();
            if (c4 && c4.toLowerCase() !== 'steam' && !isStatCell(c4)) {
              addGameToMap(c4, 'Steam');
            }

            // 3. Columna 8 (I): Epic Games
            const c8 = (cells[8] || '').trim();
            if (c8 && c8.toLowerCase() !== 'epic games' && !isStatCell(c8)) {
              addGameToMap(c8, 'Epic Games');
            }

            // 4. Columna 11 (L): Multi-plataforma (Rockstar, Battle.net, Meta, EA, Ubisoft, Amazon)
            const c11 = (cells[11] || '').trim();
            if (c11) {
              const lower11 = c11.toLowerCase();
              if (SECTION_HEADERS_COL11[lower11]) {
                activePlat11 = SECTION_HEADERS_COL11[lower11];
              } else if (activePlat11 && !isStatCell(c11)) {
                addGameToMap(c11, activePlat11);
              }
            }

            // 5. Columna 15 (P): Multi-plataforma (Indiegala, GOG)
            const c15 = (cells[15] || '').trim();
            if (c15) {
              const lower15 = c15.toLowerCase();
              if (SECTION_HEADERS_COL15[lower15]) {
                activePlat15 = SECTION_HEADERS_COL15[lower15];
              } else if (activePlat15 && !isStatCell(c15)) {
                addGameToMap(c15, activePlat15);
              }
            }
          }
        }
        currentCalcRow += rowsRepeated;
      }
    }

    // Convertir Sets a Arrays limpios para el almacenamiento local
    const finalMap = {};
    for (const key in gamesMap) {
      finalMap[key] = {
        originalTitle: Array.from(gamesMap[key].originalTitles)[0],
        platforms: Array.from(gamesMap[key].platforms)
      };
    }

    return {
      updatedAt: new Date().toISOString(),
      totalEntries,
      uniqueGames: Object.keys(finalMap).length,
      gamesMap: finalMap
    };
  }

  function extractRowCells(rowEl, maxCols = 20) {
    const cells = [];
    const cellNodes = rowEl.children;

    for (const cell of cellNodes) {
      if (!cell.localName.includes('table-cell')) continue;

      const repeat = parseInt(
        cell.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'number-columns-repeated') || '1',
        10
      );

      const pNodes = cell.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:text:1.0', 'p');
      let text = pNodes.length > 0 
        ? Array.from(pNodes).map(p => p.textContent.trim()).join(' ') 
        : cell.textContent.trim();

      const count = Math.min(repeat, maxCols - cells.length);
      for (let i = 0; i < count; i++) cells.push(text);
      if (cells.length >= maxCols) break;
    }
    return cells;
  }

  async function extractContentXmlFromZip(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const decoder = new TextDecoder();

    let eocdOffset = -1;
    const minEocdOffset = Math.max(0, buffer.byteLength - 65557);
    for (let i = buffer.byteLength - 22; i >= minEocdOffset; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) throw new Error('Invalid ODS file.');

    const cdEntries = view.getUint16(eocdOffset + 10, true);
    let cdOffset = view.getUint32(eocdOffset + 16, true);

    for (let e = 0; e < cdEntries; e++) {
      if (cdOffset + 46 > buffer.byteLength) break;
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;

      const compressionMethod = view.getUint16(cdOffset + 10, true);
      const compressedSize = view.getUint32(cdOffset + 20, true);
      const fileNameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localHeaderOffset = view.getUint32(cdOffset + 42, true);

      const fileName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + fileNameLen));

      if (fileName === 'content.xml') {
        if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
          throw new Error('Zip64 .ods files are not supported.');
        }
        if (localHeaderOffset + 30 > buffer.byteLength) {
          throw new Error('Corrupt .ods local header.');
        }
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        if (dataStart + compressedSize > buffer.byteLength) {
          throw new Error('Corrupt .ods entry length.');
        }
        const compressedData = bytes.subarray(dataStart, dataStart + compressedSize);

        if (compressionMethod === 0) return decoder.decode(compressedData);
        if (compressionMethod === 8) return await inflateRawBytes(compressedData);
      }
      cdOffset += 46 + fileNameLen + extraLen + commentLen;
    }
    return null;
  }

  async function inflateRawBytes(compressedData) {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();

    writer.write(compressedData).catch(() => {});
    writer.close().catch(() => {});

    const chunks = [];
    let totalLen = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLen += value.byteLength;
      }
    }

    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8').decode(combined);
  }

  /**
   * Búsqueda inteligente y unificación de plataformas:
   * Recopila TODAS las plataformas de cualquier variante del título encontrada en la biblioteca ODS.
   */
  function findGameInLibrary(gamesMap, rawTitle) {
    const cleanQuery = normalizeTitle(rawTitle);
    if (!cleanQuery) return null;

    // 1. Coincidencia exacta con la clave normalizada — devolver sin ejecutar subcadenas
    if (gamesMap[cleanQuery]) {
      return {
        originalTitle: gamesMap[cleanQuery].originalTitle,
        platforms: [...gamesMap[cleanQuery].platforms]
      };
    }

    // 2. Coincidencias cruzadas (por si en una columna se guardó con subtítulo o variación)
    const matchedPlatforms = new Set();
    let bestOriginalTitle = '';
    let found = false;

    const queryNums = (cleanQuery.match(/\d+/g) || []).sort().join(',');

    for (const key in gamesMap) {
      if (key.length >= 4 && cleanQuery.length >= 4) {
        const shorter = key.length <= cleanQuery.length ? key : cleanQuery;
        const longer = key.length <= cleanQuery.length ? cleanQuery : key;
        const escapedShorter = shorter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundaryRegex = new RegExp('(^|\\s)' + escapedShorter + '(\\s|$)', 'i');

        if (boundaryRegex.test(longer)) {
          // Rechazar coincidencias parciales con secuencias numéricas distintas
          // (ej. "portal" vs "portal 2", "dark souls" vs "dark souls 3")
          const keyNums = (key.match(/\d+/g) || []).sort().join(',');
          if (queryNums !== keyNums) continue;

          gamesMap[key].platforms.forEach(p => matchedPlatforms.add(p));
          if (!bestOriginalTitle) bestOriginalTitle = gamesMap[key].originalTitle;
          found = true;
        }
      }
    }

    if (!found) return null;

    return {
      originalTitle: bestOriginalTitle || rawTitle,
      platforms: Array.from(matchedPlatforms)
    };
  }

  return {
    parseODSBuffer,
    normalizeTitle,
    findGameInLibrary
  };
})();
