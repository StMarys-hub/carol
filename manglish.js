/* Offline Malayalam -> Manglish Transliteration Engine
 * Zero external dependencies — works 100% offline in the Carol Songbook PWA.
 * Handles:
 *  - Unicode NFC healing + broken combining-mark repair
 *  - Atomic & legacy (consonant + virama + ZWJ) Chillu letters
 *  - Natural Malayalam conjuncts (ന്റ, റ്റ, ങ്ങ, ഞ്ച, ഞ്ഞ, ണ്ട, മ്പ, ച്ച, ത്ത, ക്ഷ, etc.)
 *  - Intervocalic retroflex softening (ട -> d), word-final samvruthokaram (് -> u), and യ് -> y
 *  - Curated Christian/Carol liturgical word dictionary
 *  - Mixed-script preservation (English lines, repeat markers (2), punctuation, stanza breaks)
 */

window.MalayalamToManglish = (function () {
  const ML_REGEX = /[\u0D00-\u0D7F]/;
  const EN_REGEX = /[A-Za-z]/;
  const VIRAMA = "\u0D4D";
  const ZWNJ = "\u200C";
  const ZWJ = "\u200D";

  // Curated Christmas Carol & Christian liturgical overrides (exact word match, lowercase output)
  const WORD_OVERRIDES = {
    "യേശു": "yeshu",
    "യേശുവേ": "yeshuve",
    "യേശുവിൻ": "yeshuvin",
    "യേശുനാഥാ": "yeshunaadha",
    "ഉണ്ണിയേശു": "unniyeshu",
    "ഉണ്ണീശോ": "unneesho",
    "ഈശോ": "eesho",
    "ഈശോയേ": "eeshoye",
    "മിശിഹാ": "mishiha",
    "ക്രിസ്തു": "kristhu",
    "ക്രിസ്മസ്": "christmas",
    "ക്രിസ്തുമസ്": "christmas",
    "ക്രിസ്മസ്സ്": "christmas",
    "ക്രിസ്തുമസ്സ്": "christmas",
    "ജീസസ്": "jesus",
    "ഹേറോദേസ്": "herodes",
    "ബെൽസ്": "bells",
    "ക്ലോസ്": "claus",
    "എമ്മാനുവേൽ": "emmanuel",
    "ഇമ്മാനുവേൽ": "immanuel",
    "മേരി": "mary",
    "മേരിതൻ": "marythan",
    "മറിയം": "mariyam",
    "യൗസേപ്പ്": "youseppu",
    "ജോസഫ്": "joseph",
    "ബേത്ലഹേം": "bethlehem",
    "ബെത്ലഹേം": "bethlehem",
    "ബേത്ലഹേമിൽ": "bethlehemil",
    "ബെത്ലഹേമിൽ": "bethlehemil",
    "ബേത്ലഹേമിലെ": "bethlehemile",
    "ബെത്ലഹേമിലെ": "bethlehemile",
    "യഹൂദിയ": "yahoodhiya",
    "യഹൂദിയായിലെ": "yahoodhiyayile",
    "യഹൂദിയയിലെ": "yahoodhiyayile",
    "നാസറെത്ത്": "nazareth",
    "ഹല്ലെലുയ്യ": "halleluyya",
    "ഹല്ലേലുയ്യ": "halleluyya",
    "ഹല്ലേലൂയ": "halleluyya",
    "ഹല്ലേലുയാ": "halleluyya",
    "ഹല്ലെലൂയ": "halleluyya",
    "ഗ്ലോറിയ": "gloria",
    "ഓശാന": "hosanna",
    "ഹോശാന": "hosanna",
    "ആമ്മേൻ": "amen",
    "ആമേൻ": "amen",
    "ദൈവം": "daivam",
    "ദൈവമേ": "daivame",
    "ദൈവത്തിൻ": "daivathin",
    "ദൈവത്തിന്": "daivathinu",
    "ദൈവത്തിനായ്": "daivathinay",
    "സ്നേഹം": "sneham",
    "സ്നേഹമേ": "snehame",
    "നക്ഷത്രം": "nakshathram",
    "നക്ഷത്രങ്ങൾ": "nakshathrangal",
    "പുൽക്കൂട്": "pulkkoodu",
    "പുൽകുട്": "pulkoodu",
    "പുൽക്കൂട്ടിൽ": "pulkkootil",
    "പുൽക്കുടിൽ": "pulkkudil",
    "പുൽകുടിൽ": "pulkudil",
    "പുൽകുടിലിൽ": "pulkudilil",
    "പുൽക്കുടിലിൽ": "pulkkudilil",
    "ആട്ടിടയർ": "aattidayar",
    "ദൂതന്മാർ": "doothanmar",
    "ദൂതൻ": "doothan",
    "മാലാഖ": "maalakha",
    "മാലാഖമാർ": "maalakhamar",
    "രക്ഷകൻ": "rakshakan",
    "രക്ഷകനായി": "rakshakanayi",
    "രക്ഷകനായ്": "rakshakanay",
    "കുഞ്ഞാട്": "kunjaadu",
    "കുഞ്ഞാടായി": "kunjaadayi",
    "ശാന്തി": "shanthi",
    "സ്വർഗ്ഗം": "swargam",
    "സ്വർഗം": "swargam",
    "സ്വർഗ്ഗീയ": "swargeeya",
    "സ്വർഗീയ": "swargeeya",
    "നാഥാ": "naadha",
    "നാഥൻ": "naadhan",
    "പ്രഭു": "prabhu",
    "കരോൾ": "carol",
    "സാന്താക്ലോസ്": "santa claus",
    "ഹൃദയം": "hridayam",
    "ഹൃദയത്തിൽ": "hridayathil"
  };

  const INDEP_VOWELS = {
    "അ": "a",
    "ആ": "aa",
    "ഇ": "i",
    "ഈ": "ee",
    "ഉ": "u",
    "ഊ": "oo",
    "ഋ": "ri",
    "ഌ": "li",
    "എ": "e",
    "ഏ": "e",
    "ഐ": "ai",
    "ഒ": "o",
    "ഓ": "o",
    "ഔ": "au"
  };

  const MATRAS = {
    "\u0D3E": "a",  // ാ
    "\u0D3F": "i",  // ി
    "\u0D40": "ee", // ീ
    "\u0D41": "u",  // ു
    "\u0D42": "oo", // ൂ
    "\u0D43": "ri", // ൃ
    "\u0D44": "ri", // ൄ
    "\u0D46": "e",  // െ
    "\u0D47": "e",  // േ
    "\u0D48": "ai", // ൈ
    "\u0D4A": "o",  // ൊ
    "\u0D4B": "o",  // ോ
    "\u0D4C": "au", // ൌ
    "\u0D57": "au"  // ൗ
  };

  const CHILLU = {
    "\u0D4E": "r", // ൎ dot reph
    "\u0D54": "m", // ൔ chillu m
    "\u0D55": "y", // ൕ chillu y
    "\u0D56": "l", // ൖ chillu lll
    "\u0D7A": "n", // ൺ
    "\u0D7B": "n", // ൻ
    "\u0D7C": "r", // ർ
    "\u0D7D": "l", // ൽ
    "\u0D7E": "l", // ൾ
    "\u0D7F": "k"  // ൿ
  };

  // Multi-codepoint conjuncts (longest matched first)
  const CONJUNCTS = [
    ["സ\u0D4Dത\u0D4Dര", "sthr"],
    ["സ\u0D4Dറ\u0D4Dറ", "st"],
    ["സ\u0D4Dട\u0D4Dട", "st"],
    ["ഷ\u0D4Dട", "sht"],
    ["ക\u0D4Dഷ", "ksh"],
    ["ജ\u0D4Dഞ", "jn"],
    ["ന\u0D4Dറ", "nt"],
    ["റ\u0D4Dറ", "tt"],
    ["ങ\u0D4Dക", "nk"],
    ["ങ\u0D4Dങ", "ng"],
    ["ഞ\u0D4Dച", "nj"],
    ["ഞ\u0D4Dഞ", "nj"],
    ["ണ\u0D4Dട", "nd"],
    ["ണ\u0D4Dണ", "nn"],
    ["ന\u0D4Dത", "nth"],
    ["ന\u0D4Dദ", "nd"],
    ["ന\u0D4Dധ", "ndh"],
    ["ന\u0D4Dന", "nn"],
    ["മ\u0D4Dപ", "mb"],
    ["മ\u0D4Dമ", "mm"],
    ["ച\u0D4Dഛ", "chh"],
    ["ച\u0D4Dച", "ch"],
    ["ത\u0D4Dഥ", "th"],
    ["ത\u0D4Dത", "th"],
    ["ദ\u0D4Dധ", "ddh"],
    ["ട\u0D4Dട", "tt"],
    ["ക\u0D4Dക", "kk"],
    ["പ\u0D4Dപ", "pp"],
    ["ബ\u0D4Dബ", "bb"],
    ["ഗ\u0D4Dഗ", "gg"],
    ["ജ\u0D4Dജ", "jj"],
    ["ഡ\u0D4Dഡ", "dd"],
    ["ദ\u0D4Dദ", "dd"],
    ["ല\u0D4Dല", "ll"],
    ["ള\u0D4Dള", "ll"],
    ["യ\u0D4Dയ", "yy"],
    ["വ\u0D4Dവ", "vv"],
    ["സ\u0D4Dസ", "ss"],
    ["ശ\u0D4Dശ", "sh"],
    ["ശ\u0D4Dച", "sch"],
    ["ശ\u0D4Dവ", "shw"],
    ["ത\u0D4Dവ", "thw"],
    ["സ\u0D4Dട", "st"],
    ["സ\u0D4Dഥ", "sth"],
    ["സ\u0D4Dവ", "sw"],
    ["ത\u0D4Dര", "thr"],
    ["പ\u0D4Dര", "pr"],
    ["ക\u0D4Dര", "kr"],
    ["ഗ\u0D4Dര", "gr"],
    ["ശ\u0D4Dര", "shr"],
    ["ദ\u0D4Dര", "dr"],
    ["ഭ\u0D4Dര", "bhr"],
    ["വ\u0D4Dര", "vr"]
  ];

  // Index conjuncts by leading character (preserving longest-first order) for O(1) bucket lookup
  const CONJUNCTS_BY_FIRST = Object.create(null);
  for (let i = 0; i < CONJUNCTS.length; i++) {
    const first = CONJUNCTS[i][0][0];
    if (!CONJUNCTS_BY_FIRST[first]) CONJUNCTS_BY_FIRST[first] = [];
    CONJUNCTS_BY_FIRST[first].push(CONJUNCTS[i]);
  }

  const CONSONANTS = {
    "ക": "k",
    "ഖ": "kh",
    "ഗ": "g",
    "ഘ": "gh",
    "ങ": "ng",
    "ച": "ch",
    "ഛ": "chh",
    "ജ": "j",
    "ഝ": "jh",
    "ഞ": "nj",
    "ട": "t",
    "ഠ": "th",
    "ഡ": "d",
    "ഢ": "dh",
    "ണ": "n",
    "ത": "th",
    "ഥ": "th",
    "ദ": "d",
    "ധ": "dh",
    "ന": "n",
    "പ": "p",
    "ഫ": "ph",
    "ബ": "b",
    "ഭ": "bh",
    "മ": "m",
    "യ": "y",
    "ര": "r",
    "റ": "r",
    "ല": "l",
    "ള": "l",
    "ഴ": "zh",
    "വ": "v",
    "ശ": "sh",
    "ഷ": "sh",
    "സ": "s",
    "ഹ": "h",
    "ഩ": "n",
    "ഺ": "t"
  };

  const DIGITS = {
    "൦": "0",
    "൧": "1",
    "൨": "2",
    "൩": "3",
    "൪": "4",
    "൫": "5",
    "൬": "6",
    "൭": "7",
    "൮": "8",
    "൯": "9"
  };

  function hasMalayalam(text) {
    return ML_REGEX.test(String(text || ""));
  }

  function hasLatin(text) {
    return EN_REGEX.test(String(text || ""));
  }

  function analyzeScript(text) {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let mlLines = 0;
    let enOnlyLines = 0;
    let mixedLines = 0;
    for (const line of lines) {
      const m = ML_REGEX.test(line);
      const e = EN_REGEX.test(line);
      if (m && e) mixedLines++;
      else if (m) mlLines++;
      else if (e) enOnlyLines++;
    }
    return {
      hasMalayalam: mlLines > 0 || mixedLines > 0,
      hasLatin: enOnlyLines > 0 || mixedLines > 0,
      mlLines,
      enOnlyLines,
      mixedLines,
      // Likely already bilingual if there are multiple Malayalam lines AND multiple English-only lyric lines
      isLikelyBilingual: mlLines >= 2 && enOnlyLines >= 3
    };
  }

  function normalizeMalayalam(raw) {
    let s = String(raw || "");
    if (window.CarolSongbook && typeof window.CarolSongbook.cleanLyrics === "function") {
      s = window.CarolSongbook.cleanLyrics(s);
    } else {
      s = s
        .replace(/([\u0D05-\u0D3A\u0D3E-\u0D4D])[ \t\u00A0\u200B\uFEFF]+([\u0D02\u0D03\u0D3E-\u0D4D\u0D57]+)/g, "$1$2")
        .replace(/([\u0D02\u0D03\u0D3E-\u0D4D\u0D57])\1+/g, "$1")
        .normalize("NFC");
    }
    // Convert legacy consonant + virama + ZWJ sequences to atomic Unicode chillu letters
    // and normalize informal mobile-keyboard ൻറ -> ന്റ
    s = s
      .replace(/ണ\u0D4D\u200D/g, "\u0D7A")
      .replace(/ന\u0D4D\u200D/g, "\u0D7B")
      .replace(/[രറ]\u0D4D\u200D/g, "\u0D7C")
      .replace(/ല\u0D4D\u200D/g, "\u0D7D")
      .replace(/ള\u0D4D\u200D/g, "\u0D7E")
      .replace(/ക\u0D4D\u200D/g, "\u0D7F")
      .replace(/\u0D7Bറ/g, "ന\u0D4Dറ");
    return s;
  }

  function transliterateWord(rawWord) {
    if (!rawWord) return "";
    // Lookup override ignoring ZWNJ/ZWJ
    const lookupKey = rawWord.replace(/[\u200C\u200D]/g, "");
    if (WORD_OVERRIDES[lookupKey]) {
      return WORD_OVERRIDES[lookupKey];
    }

    const w = rawWord;
    const len = w.length;
    let out = "";
    let i = 0;

    while (i < len) {
      const ch = w[i];

      // Skip zero-width joiners/non-joiners (already handled at virama boundaries)
      if (ch === ZWNJ || ch === ZWJ) {
        i++;
        continue;
      }

      // Malayalam digits
      if (DIGITS[ch]) {
        out += DIGITS[ch];
        i++;
        continue;
      }

      // Chillu letters
      if (CHILLU[ch]) {
        out += CHILLU[ch];
        i++;
        continue;
      }

      // Independent vowels
      if (INDEP_VOWELS[ch]) {
        out += INDEP_VOWELS[ch];
        i++;
        continue;
      }

      // Anusvara (ം) & Visarga (ഃ)
      if (ch === "\u0D02") {
        out += "m";
        i++;
        continue;
      }
      if (ch === "\u0D03") {
        out += "h";
        i++;
        continue;
      }

      // Try matching multi-character conjunct first (O(1) bucket lookup by leading char)
      let matchedBase = "";
      let advance = 0;
      let lastConsonantChar = "";

      const bucket = CONJUNCTS_BY_FIRST[ch];
      if (bucket) {
        for (let c = 0; c < bucket.length; c++) {
          const [seq, rom] = bucket[c];
          if (w.startsWith(seq, i)) {
            matchedBase = rom;
            advance = seq.length;
            lastConsonantChar = seq[seq.length - 1];
            break;
          }
        }
      }

      if (!matchedBase && CONSONANTS[ch]) {
        // Intervocalic retroflex 'ട' softens to 'd', but NOT after virama (e.g., ഇഷ്ടം, ഡോക്ടർ) or chillu ൿ
        let prevIdx = i - 1;
        while (prevIdx >= 0 && (w[prevIdx] === ZWNJ || w[prevIdx] === ZWJ)) prevIdx--;
        const prevCh = prevIdx >= 0 ? w[prevIdx] : "";
        if (ch === "ട" && prevCh && prevCh !== VIRAMA && prevCh !== "\u0D7F") {
          matchedBase = "d";
        } else {
          matchedBase = CONSONANTS[ch];
        }
        advance = 1;
        lastConsonantChar = ch;
      }

      if (matchedBase) {
        i += advance;
        const next = i < len ? w[i] : "";

        // Followed by a dependent vowel sign (matra)
        if (MATRAS[next]) {
          out += matchedBase + MATRAS[next];
          i++;
          // Handle samvruthokaram (ു്): trailing virama after ു adds nothing
          if (next === "\u0D41" && i < len && w[i] === VIRAMA) {
            i++;
          }
        } else if (next === VIRAMA) {
          i++; // consume virama
          // Check what follows the virama (ignoring ZWNJ/ZWJ)
          let lookaheadIdx = i;
          const hadZwnj = lookaheadIdx < len && w[lookaheadIdx] === ZWNJ;
          while (lookaheadIdx < len && (w[lookaheadIdx] === ZWNJ || w[lookaheadIdx] === ZWJ)) {
            lookaheadIdx++;
          }
          const atWordEnd = lookaheadIdx >= len;
          if (atWordEnd) {
            // Word-final യ് -> "y" (e.g., സൂനുവായ് -> soonuvay); otherwise half-u ("u")
            if (lastConsonantChar === "യ") {
              out += matchedBase;
            } else {
              out += matchedBase + "u";
            }
          } else if (hadZwnj) {
            // Explicit ZWNJ after virama (e.g., ബേത്‌ലഹേം) keeps consonant cluster crisp without inherent 'a'
            out += matchedBase;
          } else {
            // Medial virama: suppress inherent 'a'
            out += matchedBase;
          }
        } else {
          // Inherent 'a' vowel
          out += matchedBase + "a";
        }
        continue;
      }

      // Stray matra or virama (defensive fallback)
      if (MATRAS[ch]) {
        out += MATRAS[ch];
        i++;
        continue;
      }
      if (ch === VIRAMA) {
        i++;
        continue;
      }

      // Any other character (punctuation, etc.)
      out += ch;
      i++;
    }

    return out;
  }

  function capitalizeLineStart(line) {
    return line.replace(/^([^A-Za-z]*)([a-z])/, (_, prefix, firstChar) => prefix + firstChar.toUpperCase());
  }

  function convertNormalizedLine(line) {
    if (!ML_REGEX.test(line)) return line;
    const converted = line.replace(/[\u0D00-\u0D7F\u200C\u200D]+/g, (token) => transliterateWord(token));
    return capitalizeLineStart(converted);
  }

  function convertLine(line) {
    return convertNormalizedLine(normalizeMalayalam(line));
  }

  function convertText(rawText) {
    const normalized = normalizeMalayalam(rawText);
    if (!normalized) return "";
    return normalized
      .split(/\r?\n/)
      .map((line) => convertNormalizedLine(line))
      .join("\n");
  }

  // Converts only lines containing Malayalam (preserving stanza breaks), omitting already-English/Manglish lines
  function convertMalayalamLinesOnly(rawText) {
    const normalized = normalizeMalayalam(rawText);
    if (!normalized) return "";
    const outLines = [];
    for (const line of normalized.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (outLines.length && outLines[outLines.length - 1] !== "") outLines.push("");
      } else if (ML_REGEX.test(trimmed)) {
        outLines.push(convertNormalizedLine(line));
      }
    }
    return outLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function convertTitle(rawTitle) {
    const clean = normalizeMalayalam(rawTitle).replace(/\s+/g, " ").trim();
    if (!clean) return "";
    if (!ML_REGEX.test(clean)) return clean;
    const converted = clean.replace(/[\u0D00-\u0D7F\u200C\u200D]+/g, (token) => transliterateWord(token));
    // Title-case word starts without capitalizing after apostrophes (e.g., God's)
    return converted.replace(/(^|[\s(\["/-])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
  }

  return {
    hasMalayalam,
    hasLatin,
    analyzeScript,
    convertLine,
    convertText,
    convertMalayalamLinesOnly,
    convertTitle
  };
})();
