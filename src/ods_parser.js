/**
 * Steam Badge Tools — Native ODS Multi-Column Parser (Advanced Normalization & Multi-Platform Merging)
 */

const SBT_ODS = (() => {
  'use strict';

  function getPlatformForCell(colIndex, rowNum) {
    switch (colIndex) {
      case 0: return 'Xbox';
      case 1: return 'Steam';
      case 2: return 'Epic Games';
      case 3:
        if (rowNum < 33) return null;
        if (rowNum < 35) return 'Rockstar';
        if (rowNum < 37) return 'Battle.net';
        if (rowNum < 82) return 'Meta';
        if (rowNum < 112) return 'EA';
        if (rowNum < 146) return 'Ubisoft';
        return 'Amazon';
      case 4:
        if (rowNum < 303) return 'Indiegala';
        return 'GOG';
      default:
        return null;
    }
  }

  const IGNORED_HEADERS = new Set([
    'xbox', 'steam', 'epic', 'epic games', 'rockstar', 'battle.net',
    'meta', 'ea', 'ea app', 'origin', 'ubisoft', 'amazon', 'prime gaming',
    'indiegala', 'gog'
  ]);

  async function parseODSBuffer(arrayBuffer) {
    const xmlString = await extractContentXmlFromZip(arrayBuffer);
    if (!xmlString) throw new Error('No se encontró content.xml en el archivo .ods');

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, 'application/xml');
    const tables = doc.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'table');

    const gamesMap = {};
    let totalEntries = 0;

    for (const table of tables) {
      const rowNodes = table.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'table-row');
      let currentCalcRow = 1;

      for (let r = 0; r < rowNodes.length; r++) {
        const rowEl = rowNodes[r];
        const rowsRepeated = parseInt(
          rowEl.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:table:1.0', 'number-rows-repeated') || '1',
          10
        );

        const cells = extractRowCells(rowEl, 5);
        const isRowEmpty = cells.every(c => !c);

        if (!isRowEmpty) {
          const repeatLimit = Math.min(rowsRepeated, 50);
          for (let repeatIdx = 0; repeatIdx < repeatLimit; repeatIdx++) {
            const actualRowNumber = currentCalcRow + repeatIdx;

            for (let col = 0; col < 5; col++) {
              const rawText = (cells[col] || '').trim();
              if (!rawText) continue;
              if (IGNORED_HEADERS.has(rawText.toLowerCase())) continue;

              const platformName = getPlatformForCell(col, actualRowNumber);
              if (!platformName) continue;

              const clean = normalizeTitle(rawText);
              if (clean.length < 2) continue;

              if (!gamesMap[clean]) {
                gamesMap[clean] = {
                  originalTitles: new Set(),
                  platforms: new Set()
                };
              }

              gamesMap[clean].originalTitles.add(rawText);
              gamesMap[clean].platforms.add(platformName);
              totalEntries++;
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

  function extractRowCells(rowEl, maxCols = 5) {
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
    if (eocdOffset === -1) throw new Error('Archivo ODS inválido.');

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
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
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
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          totalLen += value.byteLength;
        }
      }
    } catch (err) {
      if (totalLen === 0) throw err;
    }

    const combined = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder('utf-8').decode(combined);
  }

  function normalizeTitle(str) {
    let text = (str || '')
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[®™©:’'.,\-!?()[\]]/g, ' ')
      .replace(/\s*-\s*(standard|deluxe|collector s|digital deluxe|goty|game of the year|definitive|complete|ultimate|enhanced)\s*edition/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Diccionario rápido de equivalencias comunes (ej: gta v -> grand theft auto v)
    const synonyms = {
      'gta v': 'grand theft auto v',
      'gta san andreas': 'grand theft auto san andreas',
      'gta iv': 'grand theft auto iv',
      'witcher 3': 'the witcher 3 wild hunt',
      'skyrim': 'the elder scrolls v skyrim'
    };

    return synonyms[text] || text;
  }

  /**
   * Búsqueda inteligente por coincidencia exacta o por inclusión parcial
   * para resolver casos donde el título en Steam difiere ligeramente del ODS.
   */
  function findGameInLibrary(gamesMap, rawTitle) {
    const cleanQuery = normalizeTitle(rawTitle);
    if (!cleanQuery) return null;

    // 1. Coincidencia exacta normalizada
    if (gamesMap[cleanQuery]) {
      return gamesMap[cleanQuery];
    }

    // 2. Coincidencia parcial robusta (si el ODS dice "GTA V" y Steam "Grand Theft Auto V", o viceversa)
    for (const key in gamesMap) {
      if (key.length > 3 && (cleanQuery.includes(key) || key.includes(cleanQuery))) {
        return gamesMap[key];
      }
    }

    return null;
  }

  return {
    parseODSBuffer,
    normalizeTitle,
    findGameInLibrary
  };
})();