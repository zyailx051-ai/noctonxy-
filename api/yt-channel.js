/* ============================================================
   Noctonyx — fungsi serverless Vercel: profil kreator YouTube.

   Kenapa ada file ini? (V23, item G)
   Mengetuk nama artis di Noctonyx membuka tampilan profil kreator:
   avatar besar, nama, jumlah subscriber, tombol Ikuti (di dalam
   aplikasi), dan daftar lagu kreator itu (lewat /api/yt-playlist
   pada uploads playlist UU + channelId). Fungsi ini memanggil
   channels.list (part=snippet,statistics) — biayanya 1 unit per
   panggilan, dan hasilnya di-cache 24 jam di perangkat.

   Halaman web memanggil /api/yt-channel?id=<channelId>
   Kunci diambil dari environment variable YT_API_KEY (sama seperti
   api/yt-search.js). JANGAN pernah menulis kunci di dalam file ini
   atau di index.html.

   Batasan jujur: tombol "Ikuti" di Noctonyx adalah ikuti DI DALAM
   APLIKASI (disimpan lokal) — BUKAN subscribe sungguhan di akun
   YouTube pengguna (itu butuh login OAuth YouTube terpisah, bukan
   cuma API key). UI memakai "Ikuti"/"Diikuti", bukan "Subscribe".

   Tanpa kunci, fungsi ini menjawab 501 dan halaman web tetap
   menampilkan tampilan kreator dengan nama dari lagu + avatar
   inisial (tanpa jumlah subscriber).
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

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }

  var key = process.env.YT_API_KEY;
  if (!key) {
    res.status(501).json({ error: "no_key", message: "YT_API_KEY belum dipasang di environment variable server." });
    return;
  }

  /* ID channel YouTube selalu "UC" + 22 karakter [A-Za-z0-9_-].
     Tolak id aneh supaya tidak jadi jalur sembarang. */
  var id = ((req.query && req.query.id) || "").toString().trim();
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(id)) {
    res.status(400).json({ error: "bad_id" });
    return;
  }

  try {
    var cUrl = "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&id=" +
      encodeURIComponent(id) + "&key=" + encodeURIComponent(key);
    var cRes = await fetch(cUrl);
    if (!cRes.ok) throw new Error("channels HTTP " + cRes.status);
    var cData = await cRes.json();
    var ch = (cData.items || [])[0];
    if (!ch || !ch.snippet) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    var thumbs = ch.snippet.thumbnails || {};
    var avatar = (thumbs.high && thumbs.high.url) ||
      (thumbs.medium && thumbs.medium.url) ||
      (thumbs.default && thumbs.default.url) || null;
    /* subscriberCount disembunyikan pemilik channel -> null; halaman
       menampilkan "—" / menyembunyikan angkanya, bukan 0. */
    var subs = null;
    if (ch.statistics && !ch.statistics.hiddenSubscriberCount &&
        ch.statistics.subscriberCount !== undefined && ch.statistics.subscriberCount !== null) {
      var n = parseInt(ch.statistics.subscriberCount, 10);
      if (!isNaN(n)) subs = n;
    }
    var desc = decodeEnt(ch.snippet.description || "").trim();
    if (desc.length > 500) desc = desc.slice(0, 500).trim() + "…";

    res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=3600");
    res.status(200).json({
      id: ch.id,
      title: decodeEnt(ch.snippet.title || "Kreator"),
      avatar: avatar,
      subs: subs,
      desc: desc
    });
  } catch (err) {
    res.status(502).json({ error: "upstream", message: String(err && err.message || err) });
  }
};
