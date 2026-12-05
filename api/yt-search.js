/* ============================================================
   Noctonyx — fungsi serverless Vercel: pencarian YouTube.

   Kenapa ada file ini?
   Pencarian YouTube dari browser lewat cermin publik (Invidious /
   Piped) sering gagal dari jaringan pengguna. Fungsi ini berjalan
   di server Vercel dan memanggil YouTube Data API v3 resmi, jadi
   hasilnya andal. Halaman web memanggil /api/yt-search?q=...

   CARA PASANG KUNCI (sekali saja, oleh pemilik web):
   1. Buka https://console.cloud.google.com/ → buat project baru.
   2. Menu "APIs & Services" → "Library" → cari "YouTube Data API v3"
      → Enable.
   3. Menu "APIs & Services" → "Credentials" → "Create Credentials"
      → "API key". Salin kuncinya.
   4. Di Vercel: project Noctonyx → Settings → Environment Variables
      → tambah nama  YT_API_KEY  dengan nilai kunci tadi → Save,
      lalu Redeploy.
   JANGAN pernah menulis kunci di dalam file ini atau di index.html.

   Tanpa kunci, fungsi ini menjawab 501 dan halaman web memakai
   hasil katalog lain saja (Audius).
   ============================================================ */

/* Judul dari YouTube Data API masih mengandung HTML entities
   (mis. &amp; &#39; &quot;). Decode di sini supaya yang sampai
   ke halaman sudah bersih; halaman juga men-decode lagi sebagai
   pengaman. */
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

  var q = ((req.query && req.query.q) || "").toString().trim();
  if (q.length < 2) {
    res.status(400).json({ error: "bad_query" });
    return;
  }

  try {
    /* videoCategoryId=10 (Musik): menyaring hasil non-musik
       (gosip, Shorts, vlog) supaya yang muncul benar-benar lagu.
       V12: maxResults 50 — satu panggilan search.list biayanya TETAP
       100 unit berapapun hasilnya, jadi 50 hasil = 2x lagu per kuota.
       V20: safeSearch=strict — memfilter konten yang dibatasi/eksplisit
       dari hasil pencarian (laporan Zxleu: hasil "night changes" penuh
       upload spam thumbnail perempuan berbikini). Batasan jujur:
       safeSearch tidak menjamin 100% bersih — spam yang tidak ditandai
       YouTube tetap lolos, jadi halaman juga memfilter di client
       (filterSearchResults di index.html). */
    var searchUrl = "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video" +
      "&videoEmbeddable=true&videoCategoryId=10&safeSearch=strict&maxResults=50&q=" + encodeURIComponent(q) +
      "&key=" + encodeURIComponent(key);
    var sRes = await fetch(searchUrl);
    if (!sRes.ok) throw new Error("search HTTP " + sRes.status);
    var sData = await sRes.json();
    var found = (sData.items || []).filter(function (it) {
      return it && it.id && it.id.videoId && it.snippet;
    });
    if (!found.length) {
      res.setHeader("Cache-Control", "s-maxage=60");
      res.status(200).json({ items: [] });
      return;
    }

    /* durasi asli tiap video (1 panggilan untuk semua id) */
    var durations = {};
    try {
      var ids = found.map(function (it) { return it.id.videoId; }).join(",");
      var vRes = await fetch("https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=" +
        encodeURIComponent(ids) + "&key=" + encodeURIComponent(key));
      if (vRes.ok) {
        var vData = await vRes.json();
        (vData.items || []).forEach(function (v) {
          durations[v.id] = parseDuration(v.contentDetails && v.contentDetails.duration);
        });
      }
    } catch (e) { /* durasi opsional — abaikan kalau gagal */ }

    var items = found.map(function (it) {
      return {
        id: it.id.videoId,
        title: decodeEnt(it.snippet.title || "Video YouTube"),
        author: decodeEnt(String(it.snippet.channelTitle || "YouTube").replace(/ - Topic$/, "")),
        channelId: it.snippet.channelId || null, /* V23 (G): profil kreator */
        duration: durations[it.id.videoId] || 0
      };
    });

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({ items: items });
  } catch (err) {
    res.status(502).json({ error: "upstream", message: String(err && err.message || err) });
  }
};
