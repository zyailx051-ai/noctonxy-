/* ============================================================
   Noctonyx — fungsi serverless Vercel: isi playlist YouTube.

   Kenapa ada file ini? (V12)
   Satu panggilan search.list menghabiskan 100 unit kuota YouTube
   Data API v3, sementara playlistItems.list hanya 1 unit per
   panggilan (50 video per panggilan) — 100x lebih murah. Rak
   Beranda yang isinya playlist publik YouTube memakai fungsi ini,
   supaya kuota harian 10.000 unit tidak habis untuk rak saja.

   Halaman web memanggil /api/yt-playlist?id=<playlistId>&pageToken=...
   Kunci diambil dari environment variable YT_API_KEY (sama seperti
   api/yt-search.js). JANGAN pernah menulis kunci di dalam file ini
   atau di index.html.

   Tanpa kunci, fungsi ini menjawab 501 dan halaman web jatuh ke
   /api/yt-search dengan query cadangan rak itu (perilaku lama).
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

  var id = ((req.query && req.query.id) || "").toString().trim();
  /* ID playlist YouTube: diawali PL / UU / OLAK / RD / FL / LL, lalu
     karakter base64. Tolak id aneh supaya tidak jadi jalur sembarang. */
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) {
    res.status(400).json({ error: "bad_id" });
    return;
  }
  var pageToken = ((req.query && req.query.pageToken) || "").toString().trim();

  try {
    var plUrl = "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=" +
      encodeURIComponent(id) +
      (pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : "") +
      "&key=" + encodeURIComponent(key);
    var pRes = await fetch(plUrl);
    if (!pRes.ok) throw new Error("playlistItems HTTP " + pRes.status);
    var pData = await pRes.json();
    var found = (pData.items || []).filter(function (it) {
      var vid = it && it.snippet && it.snippet.resourceId && it.snippet.resourceId.videoId;
      var kind = it && it.snippet && it.snippet.resourceId && it.snippet.resourceId.kind;
      var title = it && it.snippet && it.snippet.title;
      /* lewati video privat / terhapus (judulnya "Private video" /
         "Deleted video") dan item bukan video */
      return vid && kind === "youtube#video" && title &&
        title !== "Private video" && title !== "Deleted video";
    });
    if (!found.length) {
      res.setHeader("Cache-Control", "s-maxage=60");
      res.status(200).json({ items: [], nextPageToken: pData.nextPageToken || null });
      return;
    }

    /* durasi asli tiap video (1 panggilan untuk semua id — total
       2 unit per 50 video, tetap 50x lebih murah dari search) */
    var durations = {};
    try {
      var ids = found.map(function (it) { return it.snippet.resourceId.videoId; }).join(",");
      var vRes = await fetch("https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=" +
        encodeURIComponent(ids) + "&key=" + encodeURIComponent(key));
      if (vRes.ok) {
        var vData = await vRes.json();
        (vData.items || []).forEach(function (v) {
          durations[v.id] = parseDuration(v.contentDetails && v.contentDetails.duration);
        });
      }
    } catch (e) { /* durasi opsional — video tetap dikirim tanpa durasi */ }

    var items = found.map(function (it) {
      var vid = it.snippet.resourceId.videoId;
      return {
        id: vid,
        title: decodeEnt(it.snippet.title || "Video YouTube"),
        author: decodeEnt(String(it.snippet.videoOwnerChannelTitle || it.snippet.channelTitle || "YouTube").replace(/ - Topic$/, "")),
        channelId: it.snippet.videoOwnerChannelId || it.snippet.channelId || null, /* V23 (G): profil kreator */
        duration: durations[vid] || 0
      };
    });

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({ items: items, nextPageToken: pData.nextPageToken || null });
  } catch (err) {
    res.status(502).json({ error: "upstream", message: String(err && err.message || err) });
  }
};
