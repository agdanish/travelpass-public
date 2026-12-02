// Injected into a page by scripts/design/extract.ts. Plain browser JavaScript (no build step).
// Measures the rendered design: colours, type, spacing, radii, shadows, motion, components, icons and layout.
// Reads only what the page already shows; it never clicks, submits or stores anything.
(() => {
  const MAX_ELEMENTS = 6000;
  const px = (v) => {
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };

  // Normalise any CSS colour syntax (rgb, hsl, oklch, color(), named) to #rrggbb[aa] by painting one pixel.
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const colorCache = new Map();
  const norm = (c) => {
    if (!c || c === "transparent" || c === "rgba(0, 0, 0, 0)" || c === "none") return null;
    if (colorCache.has(c)) return colorCache.get(c);
    ctx.clearRect(0, 0, 1, 1);
    // Canvas ignores invalid colours, so a sentinel tells us when `c` is not a colour at all.
    ctx.fillStyle = "#010203";
    ctx.fillStyle = c;
    if (ctx.fillStyle === "#010203" && !/^#010203/i.test(c.trim())) {
      colorCache.set(c, null);
      return null;
    }
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    const hex = (n) => n.toString(16).padStart(2, "0");
    const out = a === 0 ? null : `#${hex(r)}${hex(g)}${hex(b)}${a < 255 ? hex(a) : ""}`;
    colorCache.set(c, out);
    return out;
  };

  const tally = () => new Map();
  const add = (m, k, w = 1) => {
    if (k === null || k === undefined || k === "") return;
    m.set(k, (m.get(k) || 0) + w);
  };
  const top = (m, n = 40) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, n)
      .map(([value, weight]) => ({ value, weight: Math.round(weight) }));

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && px(cs.opacity) > 0;
  };
  const firstFamily = (f) => f.split(",")[0].replace(/["']/g, "").trim();

  const styleOf = (el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      text: (el.textContent || el.getAttribute("aria-label") || el.getAttribute("title") || "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 60),
      w: Math.round(r.width),
      h: Math.round(r.height),
      color: norm(cs.color),
      bg: norm(cs.backgroundColor),
      bgImage: cs.backgroundImage !== "none" ? cs.backgroundImage.slice(0, 240) : null,
      border: px(cs.borderTopWidth) > 0 ? `${cs.borderTopWidth} ${cs.borderTopStyle} ${norm(cs.borderTopColor)}` : null,
      radius: cs.borderRadius,
      padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
      font: `${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight} ${firstFamily(cs.fontFamily)}`,
      letterSpacing: cs.letterSpacing,
      textTransform: cs.textTransform !== "none" ? cs.textTransform : null,
      shadow: cs.boxShadow !== "none" ? cs.boxShadow : null,
      backdrop: cs.backdropFilter && cs.backdropFilter !== "none" ? cs.backdropFilter : null,
      transition:
        cs.transitionDuration !== "0s"
          ? `${cs.transitionProperty} ${cs.transitionDuration} ${cs.transitionTimingFunction}`.slice(0, 160)
          : null,
      cursor: cs.cursor,
    };
  };

  let tagCounter = 0;
  const sample = (selector, n, filter = () => true, mark = null) => {
    const out = [];
    const seen = new Set();
    for (const el of document.querySelectorAll(selector)) {
      if (out.length >= n) break;
      if (!visible(el) || !filter(el)) continue;
      const s = styleOf(el);
      const sig = [s.bg, s.color, s.radius, s.border, s.font, s.padding, s.shadow].join("|");
      if (seen.has(sig)) continue;
      seen.add(sig);
      if (mark) {
        const id = `${mark}-${tagCounter++}`;
        el.setAttribute("data-tpx", id);
        s.ref = id;
      }
      out.push(s);
    }
    return out;
  };

  window.__tpStyle = (sel) => {
    const el = document.querySelector(sel);
    return el ? styleOf(el) : null;
  };

  window.__tpExtract = () => {
    const colorText = tally();
    const colorBg = tally();
    const colorBorder = tally();
    const fontFamilies = tally();
    const fontSizes = tally();
    const fontWeights = tally();
    const lineHeights = tally();
    const letterSpacing = tally();
    const radii = tally();
    const shadows = tally();
    const spacing = tally();
    const maxWidths = tally();
    const gradients = tally();
    const transitions = tally();
    const backdrops = tally();

    const elements = Array.from(document.querySelectorAll("body *")).slice(0, MAX_ELEMENTS);
    let measured = 0;
    for (const el of elements) {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || px(cs.opacity) === 0) continue;
      measured++;
      const area = r.width * r.height;
      let textLen = 0;
      for (const node of el.childNodes) if (node.nodeType === 3) textLen += node.textContent.trim().length;
      if (textLen > 0) {
        add(colorText, norm(cs.color), textLen);
        add(fontFamilies, firstFamily(cs.fontFamily), textLen);
        add(fontSizes, String(Math.round(px(cs.fontSize) * 10) / 10), textLen);
        add(fontWeights, cs.fontWeight, textLen);
        add(
          lineHeights,
          cs.lineHeight === "normal" ? "normal" : String(Math.round((px(cs.lineHeight) / px(cs.fontSize)) * 100) / 100),
          textLen,
        );
        add(letterSpacing, cs.letterSpacing, textLen);
      }
      add(colorBg, norm(cs.backgroundColor), area);
      for (const side of ["Top", "Right", "Bottom", "Left"]) {
        if (px(cs[`border${side}Width`]) > 0 && cs[`border${side}Style`] !== "none") {
          add(colorBorder, norm(cs[`border${side}Color`]), side === "Top" || side === "Bottom" ? r.width : r.height);
        }
      }
      if (cs.backgroundImage.includes("gradient")) add(gradients, cs.backgroundImage.slice(0, 300), area);
      if (px(cs.borderTopLeftRadius) > 0 || px(cs.borderBottomRightRadius) > 0) add(radii, cs.borderRadius);
      if (cs.boxShadow !== "none") add(shadows, cs.boxShadow);
      for (const p of [
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
        "marginTop",
        "marginBottom",
        "rowGap",
        "columnGap",
      ]) {
        const v = px(cs[p]);
        if (v > 0) add(spacing, String(Math.round(v)));
      }
      if (cs.maxWidth !== "none" && px(cs.maxWidth) >= 320) add(maxWidths, cs.maxWidth);
      if (cs.transitionDuration && cs.transitionDuration !== "0s")
        add(transitions, `${cs.transitionDuration} ${cs.transitionTimingFunction}`);
      if (cs.backdropFilter && cs.backdropFilter !== "none") add(backdrops, cs.backdropFilter);
    }

    // Stylesheets: custom properties, breakpoints, @font-face, colour-scheme and motion preferences.
    const vars = [];
    const breakpoints = tally();
    const fontFaces = [];
    const flags = { prefersColorScheme: false, prefersReducedMotion: false, crossOriginSheets: 0 };
    const walk = (rules, media) => {
      for (const rule of rules) {
        if (rule.cssRules && rule.conditionText !== undefined) {
          const cond = rule.conditionText || "";
          if (/prefers-color-scheme/.test(cond)) flags.prefersColorScheme = true;
          if (/prefers-reduced-motion/.test(cond)) flags.prefersReducedMotion = true;
          for (const m of cond.matchAll(/(min|max)-width:\s*([\d.]+)(px|rem|em)/g))
            add(breakpoints, `${m[1]} ${m[2]}${m[3]}`);
          walk(rule.cssRules, cond);
        } else if (rule.type === 5) {
          fontFaces.push({
            family: rule.style.getPropertyValue("font-family").replace(/["']/g, "").trim(),
            weight: rule.style.getPropertyValue("font-weight"),
            style: rule.style.getPropertyValue("font-style"),
            src: (rule.style.getPropertyValue("src").match(/url\(([^)]+)\)/) || [])[1]?.replace(/["']/g, "") ?? null,
          });
        } else if (rule.style && rule.selectorText && vars.length < 600) {
          for (const name of rule.style) {
            if (name.startsWith("--")) {
              vars.push({
                selector: rule.selectorText.slice(0, 80),
                media: media || null,
                name,
                value: rule.style.getPropertyValue(name).trim().slice(0, 160),
              });
            }
          }
        } else if (rule.cssRules) {
          walk(rule.cssRules, media);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        walk(sheet.cssRules, null);
      } catch {
        flags.crossOriginSheets++;
      }
    }

    const rootStyle = getComputedStyle(document.documentElement);
    const resolvedRootVars = [];
    for (const v of vars) {
      if (resolvedRootVars.length >= 300) break;
      if (!/^(:root|html|body)/.test(v.selector)) continue;
      const value = rootStyle.getPropertyValue(v.name).trim();
      resolvedRootVars.push({ name: v.name, value, color: norm(value) });
    }

    const buttonFilter = (el) => (el.textContent || el.getAttribute("aria-label") || "").trim().length > 0;
    const components = {
      buttons: sample(
        'button, [role="button"], a[class*="btn" i], a[class*="button" i], input[type="submit"], input[type="button"]',
        24,
        buttonFilter,
        "btn",
      ),
      links: sample(
        "a[href]",
        12,
        (el) => !/btn|button/i.test(el.className || "") && (el.textContent || "").trim().length > 1,
      ),
      inputs: sample(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), select, textarea',
        10,
        () => true,
        "inp",
      ),
      headings: ["h1", "h2", "h3", "h4", "h5", "h6"].flatMap((h) => sample(h, 3).map((s) => ({ level: h, ...s }))),
      paragraphs: sample("p", 10, (el) => (el.textContent || "").trim().length > 30),
      navigation: sample('header, nav, [role="navigation"]', 4).map((s, i) => {
        const el = document.querySelectorAll('header, nav, [role="navigation"]')[i];
        const cs = el ? getComputedStyle(el) : null;
        return { ...s, position: cs?.position ?? null, top: cs?.top ?? null, zIndex: cs?.zIndex ?? null };
      }),
      footer: sample("footer", 2),
      tabs: sample('[role="tab"], [class*="tab" i] > a, [class*="tab" i] > button', 8),
      tables: { count: document.querySelectorAll("table").length, headers: sample("th", 4), cells: sample("td", 4) },
      badges: sample("span, div, a, small, em", 16, (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const t = (el.textContent || "").trim();
        return (
          r.height <= 32 &&
          r.width <= 220 &&
          t.length > 0 &&
          t.length <= 24 &&
          norm(cs.backgroundColor) &&
          px(cs.borderTopLeftRadius) >= 4 &&
          el.children.length <= 1
        );
      }),
      cards: sample("div, section, article, li, a", 24, (el) => {
        const r = el.getBoundingClientRect();
        const area = r.width * r.height;
        if (area < 8000 || area > 600000) return false;
        const cs = getComputedStyle(el);
        const parentBg = el.parentElement ? norm(getComputedStyle(el.parentElement).backgroundColor) : null;
        const bg = norm(cs.backgroundColor);
        return (
          px(cs.borderTopLeftRadius) >= 6 &&
          (cs.boxShadow !== "none" || px(cs.borderTopWidth) > 0 || (bg && bg !== parentBg))
        );
      }),
    };

    // Icons
    const svgSizes = tally();
    const strokeWidths = tally();
    let stroke = 0;
    let fill = 0;
    const svgs = Array.from(document.querySelectorAll("svg")).filter(visible).slice(0, 500);
    for (const s of svgs) {
      const r = s.getBoundingClientRect();
      if (r.width > 96 || r.height > 96) continue;
      add(svgSizes, `${Math.round(r.width)}x${Math.round(r.height)}`);
      const strokeEl = s.querySelector('[stroke]:not([stroke="none"])');
      if (strokeEl || (getComputedStyle(s).stroke !== "none" && s.getAttribute("fill") === "none")) stroke++;
      else fill++;
      const sw = s.getAttribute("stroke-width") || strokeEl?.getAttribute("stroke-width");
      if (sw) add(strokeWidths, sw);
    }
    const iconFonts = tally();
    for (const el of elements.slice(0, 3000)) {
      const fam = getComputedStyle(el).fontFamily;
      if (/icon|iconfont|material|awesome|remix|ionic|feather/i.test(fam)) add(iconFonts, firstFamily(fam));
    }

    // Page rhythm: the first sections of the page, top to bottom.
    const sections = Array.from(document.querySelectorAll("main > *, body > *:not(script):not(style), section"))
      .filter(visible)
      .slice(0, 24)
      .map((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          h: Math.round(r.height),
          bg: norm(cs.backgroundColor),
          bgImage: cs.backgroundImage !== "none" ? cs.backgroundImage.slice(0, 160) : null,
          padY: `${cs.paddingTop} ${cs.paddingBottom}`,
          firstHeading: (el.querySelector("h1, h2, h3")?.textContent || "").trim().slice(0, 80),
        };
      });

    const has = (sel) => {
      try {
        return Boolean(document.querySelector(sel));
      } catch {
        return false;
      }
    };
    const frameworks = Object.entries({
      "Next.js": has("#__next") || has('script[src*="/_next/"]'),
      Nuxt: has("#__nuxt"),
      Vue:
        has("[data-v-app]") ||
        Array.from(document.querySelectorAll("*"))
          .slice(0, 400)
          .some((e) => [...e.attributes].some((a) => a.name.startsWith("data-v-"))),
      "Ant Design": has('[class*="ant-"]'),
      MUI: has('[class*="Mui"]'),
      "Chakra UI": has('[class*="chakra-"]'),
      "Radix UI": has("[data-radix-collection-item]") || has("[data-radix-popper-content-wrapper]"),
      Tailwind: has('[class*="px-"], [class*="py-"], [class*="text-sm"], [class*="rounded-"]'),
      Docusaurus: has('[class*="docusaurus"]'),
    })
      .filter(([, v]) => v)
      .map(([k]) => k);

    return {
      meta: {
        url: location.href,
        title: document.title,
        lang: document.documentElement.lang || null,
        themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute("content") ?? null,
        description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? null,
        icons: Array.from(document.querySelectorAll('link[rel*="icon"]'))
          .map((l) => l.href)
          .slice(0, 6),
        manifest: document.querySelector('link[rel="manifest"]')?.href ?? null,
        htmlClass: (document.documentElement.className || "").toString().slice(0, 200),
        bodyBg: norm(getComputedStyle(document.body).backgroundColor),
        bodyColor: norm(getComputedStyle(document.body).color),
        bodyFont: getComputedStyle(document.body).fontFamily,
        colorScheme: rootStyle.colorScheme || null,
        viewport: { w: innerWidth, h: innerHeight },
        documentHeight: document.documentElement.scrollHeight,
        elementsMeasured: measured,
        frameworks,
      },
      colors: {
        text: top(colorText, 24),
        background: top(colorBg, 24),
        border: top(colorBorder, 16),
        gradients: top(gradients, 10),
      },
      type: {
        families: top(fontFamilies, 10),
        sizes: top(fontSizes, 30),
        weights: top(fontWeights, 10),
        lineHeights: top(lineHeights, 12),
        letterSpacing: top(letterSpacing, 10),
        loadedFonts: Array.from(document.fonts || [])
          .filter((f) => f.status === "loaded")
          .map((f) => `${f.family.replace(/["']/g, "")} ${f.weight} ${f.style}`)
          .filter((v, i, a) => a.indexOf(v) === i)
          .slice(0, 30),
        fontFaces: fontFaces.slice(0, 40),
      },
      shape: { radii: top(radii, 16), shadows: top(shadows, 12), backdrops: top(backdrops, 6) },
      spacing: { values: top(spacing, 30), maxWidths: top(maxWidths, 12), breakpoints: top(breakpoints, 16) },
      motion: { transitions: top(transitions, 12), prefersReducedMotion: flags.prefersReducedMotion },
      theming: {
        prefersColorScheme: flags.prefersColorScheme,
        rootVars: resolvedRootVars,
        allVarsSample: vars.slice(0, 200),
        crossOriginSheets: flags.crossOriginSheets,
      },
      icons: {
        inlineSvg: svgs.length,
        sizes: top(svgSizes, 12),
        strokeStyle: stroke,
        fillStyle: fill,
        strokeWidths: top(strokeWidths, 8),
        iconFonts: top(iconFonts, 6),
        images: document.images.length,
      },
      components,
      sections,
    };
  };
})();
