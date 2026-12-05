/* ============================================================
   Noctonyx — fungsi serverless Vercel: detail video YouTube
   berdasarkan daftar ID (rak kurasi).

   Kenapa ada file ini? (V13)
   Rak kurasi "Rindu & Kenangan" berisi 5 video cover pilihan
   pengguna — lagu yang tampil harus PERSIS yang dikirim, bukan
   hasil pencarian (pencarian bisa mengembalikan video lain dengan
   judul mirip). Fungsi ini memanggil videos.list dengan daftar ID
   (maks. 50 id) — biayanya 1 unit untuk semua video sekaligus,
   tidak peduli 1 atau 50 id.

   Halaman web memanggil /api/yt-videos?ids=<id1,id2,...>
   Kunci diambil dari environment variable YT_API_KEY (sama seperti
   api/yt-search.js dan api/yt-playlist.js). JANGAN pernah menulis
   kunci di dalam file ini atau di index.html.

   Tanpa kunci, fungsi ini menjawab 501 dan halaman web jatuh ke
   oEmbed per video di sisi klien (judul + channel + thumbnail,
   tanpa durasi).
   ============================================================ */

function decodeEnt(s) {
  var map = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  return String(s || "").replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, function (m, e) {
    if (Object.prototype.hasOwnProperty.call(map, e)) return map[e];
    if (e.charAt(0) === "#") {
      var code = e.charAt(1).toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!isNaN(code)) {
        try { return String.fromCodePoint(code); } catch (err) { return m; }
      }
    }
    return m;
  });
}

function parseDuration(iso) {
  if (!iso) return 0;
  var m = String(iso).match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return (parseInt(m[1] || "0", 10) * 3600) +
         (parseInt(m[2] || "0", 10) * 60) +
         parseInt(m[3] || "0", 10);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }

  var key = process.env.YT_API_KEY;
  if (!key) {
    res.status(501).json({ error: "no_key", message: "YT_API_KEY belum dipasang di environment variable server." });
    return;
  }

  /* ID video YouTube selalu 11 karakter [A-Za-z0-9_-] (boleh diawali
     tanda hubung, mis. -wr6lIJ3XCs). Tolak id aneh supaya tidak jadi
     jalur sembarang. Maks. 50 id per panggilan (batas videos.list). */
  var raw = ((req.query && req.query.ids) || "").toString().trim();
  var ids = raw.split(",").map(function (s) { return s.trim(); })
    .filter(function (s) { return /^[A-Za-z0-9_-]{11}$/.test(s); });
  if (!ids.length) {
    res.status(400).json({ error: "bad_ids" });
    return;
  }
  ids = ids.slice(0, 50);

  try {
    var vUrl = "https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails&maxResults=50&id=" +
      encodeURIComponent(ids.join(",")) + "&key=" + encodeURIComponent(key);
    var vRes = await fetch(vUrl);
    if (!vRes.ok) throw new Error("videos HTTP " + vRes.status);
    var vData = await vRes.json();
    var items = (vData.items || []).filter(function (v) {
      return v && v.id && v.snippet;
    }).map(function (v) {
      return {
        id: v.id,
        title: decodeEnt(v.snippet.title || "Video YouTube"),
        author: decodeEnt(String(v.snippet.channelTitle || "YouTube").replace(/ - Topic$/, "")),
        channelId: v.snippet.channelId || null, /* V23 (G): profil kreator */
        duration: parseDuration(v.contentDetails && v.contentDetails.duration)
      };
    });

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({ items: items });
  } catch (err) {
    res.status(502).json({ error: "upstream", message: String(err && err.message || err) });
  }
};
