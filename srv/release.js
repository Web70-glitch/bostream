// Lit un nom de release et dit ce qu'il contient.
'use strict';

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/œ/g, 'oe').replace(/&/g, ' and ').replace(/['’]/g, ' ').replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, ' ').trim();

const pick = (s, table) => {
  const hit = table.find((x) => x[1].test(s));
  return hit ? hit[0] : '';
};

function parse(title) {
  const s = ' ' + String(title).replace(/[._\[\]()+]+/g, ' ') + ' ';
  const out = {};
  out.res = pick(s, [['2160p', /\b(2160p|4k|uhd|4klight)\b/i], ['1080p', /\b1080[pi]\b/i], ['720p', /\b720p\b/i], ['SD', /\b(480p|576p|dvdrip|xvid)\b/i]]);
  if (/\b4klight\b|\b2160p\b/i.test(s)) out.res = '2160p';
  out.source = pick(s, [['REMUX', /\bremux\b/i], ['BluRay', /\b(blu-?ray|bdrip|brrip|4klight|hdlight)\b/i], ['WEB', /\b(web|web-?dl|webrip|amzn|nf|dsnp)\b/i],
    ['HDTV', /\bhdtv\b/i], ['DVD', /\bdvd(rip)?\b/i], ['CAM', /\b(cam|hdcam|telesync|hdts|ts|md)\b/i]]);
  out.codec = pick(s, [['AV1', /\bav1\b/i], ['H265', /\b(x ?265|h ?265|hevc)\b/i], ['H264', /\b(x ?264|h ?264|avc)\b/i]]);
  out.hdr = [['DV', /\b(dv|dolby ?vision)\b/i], ['HDR10+', /\bhdr10(plus| plus)\b|\bhdr10\+/i], ['HDR', /\bhdr(10)?\b/i]]
    .filter((x) => x[1].test(' ' + title.replace(/[._]+/g, ' ') + ' ')).map((x) => x[0]);
  if (out.hdr.includes('HDR10+')) out.hdr = out.hdr.filter((x) => x !== 'HDR');
  out.lang = [['MULTI', /\bmulti\b/i], ['VFF', /\b(vff|truefrench)\b/i], ['VFQ', /\bvfq\b/i], ['VF', /\b(vf2|vfi|vf|french)\b/i],
    ['VOSTFR', /\b(vostfr|subfrench)\b/i], ['VO', /\b(vo|eng|english)\b/i]].filter((x) => x[1].test(s)).map((x) => x[0]);
  out.audio = pick(s, [['Atmos', /\batmos\b/i], ['TrueHD', /\btrue ?hd\b/i], ['DTS-HD', /\bdts[- ]?(hd|x)\b/i], ['DTS', /\bdts\b/i],
    ['EAC3', /\b(eac3|ddp\d?|dd\+)\b/i], ['AC3', /\b(ac3|dd ?5 1)\b/i], ['OPUS', /\bopus\b/i], ['AAC', /\baac\b/i]]);
  out.year = +((s.match(/\b(19[2-9]\d|20[0-4]\d)\b(?!.*\b(19[2-9]\d|20[0-4]\d)\b)/) || [])[1] || 0);

  let m;
  out.season = null; out.seasonEnd = null; out.episode = null; out.full = false;
  if ((m = s.match(/\bS(\d{1,2}) ?E(\d{1,3})(?: ?-? ?E?(\d{1,3}))?\b/i))) {
    out.season = +m[1]; out.episode = +m[2];
  } else if ((m = s.match(/\bS(\d{1,2}) ?(?:-|à|a|to) ?S?(\d{1,2})\b/i)) || (m = s.match(/\bSaisons? (\d{1,2}) (?:a|à|-) (\d{1,2})\b/i))) {
    out.season = +m[1]; out.seasonEnd = +m[2]; out.full = true;
  } else if ((m = s.match(/\b(?:S|Saison |Season )(\d{1,2})\b/i))) {
    out.season = +m[1];
  }
  if (/\b(int[eé]grale|complete|integral)\b/i.test(s) && out.episode === null) out.full = true;
  return out;
}

// La partie « titre » d'un nom de release : tout ce qui précède l'année, la saison ou la résolution.
function titlePart(title) {
  const s = String(title).replace(/[._\[\]()]+/g, ' ');
  const cut = s.search(/\b(19[2-9]\d|20[0-4]\d|S\d{1,2}(E\d+)?|Saison|Season|INTEGRALE|COMPLETE|2160p|1080p|720p|480p|MULTI|FRENCH|TRUEFRENCH|VOSTFR|VFF|WEB|BLURAY)\b/i);
  return norm(cut > 0 ? s.slice(0, cut) : s);
}

module.exports = { parse, norm, titlePart };
