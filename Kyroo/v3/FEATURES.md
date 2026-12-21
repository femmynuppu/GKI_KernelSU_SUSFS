# Apa yang bisa dipindahkan dari PerfMTK?

KYRO Modules menargetkan Xiaomi 13T. Acuannya adalah [PerfMTK 17.3](https://github.com/JUANIMAN/PerfMTK/releases/tag/v17.3), [PerfMTK Manager 9.0.0](https://github.com/JUANIMAN/PerfMTK-Manager/releases/tag/v9.0.0) dan [KYRO Alpha 11](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/tree/190a3a1a710641d217ab7d90022c2dd978b8b1e1/Kyroo/v2). Alur yang terlihat dari profil, skrip dan Manager diterapkan ulang dengan Rust, BusyBox dan WebUI KernelSU.

**Kesetaraan 1:1 belum tercapai.** Rilis PerfMTK menyertakan daemon dalam bentuk biner. [Catatan analisis](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/blob/190a3a1a710641d217ab7d90022c2dd978b8b1e1/Kyroo/v2/REA-PERFMTK-17.3.md) menjelaskan batas yang bisa diperiksa. Label fitur yang serupa tidak menjamin algoritma, penjadwalan atau hasil game yang sama.

## Perbandingan fungsi

| Fitur | Implementasi KYRO | Batas saat digunakan |
|---|---|---|
| Profil daya | Bawaan, Hemat+, Hemat, Seimbang, Performa dan Kustom | Hemat+, Hemat dan Seimbang menargetkan batas 55%, 70% dan 85% dari batas awal. Pilihan dibulatkan ke langkah frekuensi yang valid. Jika tidak ada langkah yang sesuai, batas awal dipertahankan. Performa melepaskan pembatas KYRO hingga batas awal. |
| Profil per aplikasi | Maksimal 16 aturan. Profil daya, target layar, sentuhan dan thread render bisa digabung. Setelan driver dapat mengikuti profil atau aplikasi. | Pemantau membaca aplikasi aktif dari Android. Interval 1–6 detik dan waktu tunggu 0–3 detik. Tidak memakai LSPosed. |
| Deteksi perangkat dan `-g` | [Generator Rust](engine/src/generate.rs) membaca topologi, tabel CPU dan GPU, kapasitas RAM dan batas frekuensi sebelum membuat usulan. | Penerapan profil Kustom membutuhkan kelompok CPU dan GPU yang cocok dengan 13T. Dukungan lintas SoC di luar cakupan versi ini. |
| RenderBooster | [Pemilihan thread](module/lib/render.sh) memakai CPU 4–7 bersama atau memisahkan thread game ke CPU 7 dan grafis ke CPU 4–6 jika diizinkan. | Hanya thread yang dikenali. KYRO memeriksa paket, UID, waktu lahir proses dan thread, sesi boot serta afinitas awal. Tidak mengubah cpuset sistem, IRQ, Sensor HAL atau kebijakan real-time. |
| Layar dan FPS | Target 60, 90, 120 atau 144 Hz mengikuti mode yang tersedia. Monitor memisahkan target, SurfaceFlinger, DisplayManager, batas MIUI dan batas suhu. | Permintaan yang tertunda akibat suhu hanya dicoba kembali jika batas sistem mengizinkan dan status suhu sudah normal. Angka Hz panel terpisah dari FPS game. |
| Sentuhan | Laporan Goodix 240/480 Hz, mode game dan THP Smooth jika tersedia | Akses 480 Hz memerlukan identitas dan format Goodix yang dikenal. Nilai yang dilaporkan driver belum membuktikan frekuensi fisik jari atau latensi menyeluruh. |
| FPS dan waktu frame | Pengukuran saat aplikasi terlihat dan uji game selama 90 detik. Ada grafik, median FPS dan median P95 tiap sampel. | Harus ada satu SurfaceView yang cocok dan timestamp presentasi terbaru. Tidak ada data valid berarti `–`. Hasil dihapus paling lambat 270 detik sejak tes dimulai. P95 sesi adalah median P95 antarsampel. |
| Peringatan dan batas pengisian | Pengingat 75–90%, batas pengisian dari driver serta penurunan batas arus jika tersedia | Pengingat hanya memberi notifikasi. Ambang dan arus baru harus sama dengan atau lebih rendah dari batas driver. Kembali ke sistem memulihkan nilai lama jika KYRO masih mengelolanya. Status input dijeda dan mode cepat BMS ditampilkan terpisah. |
| Suhu dan PowerHAL | Diagnostik PowerHAL AIDL, status HAL suhu, tingkat pembatasan, kulit perangkat dan zona suhu. Respons suhu KYRO dapat dipilih untuk sekarang dan saat mulai ulang. | Sistem tetap mengelola sensor dan perlindungan suhu. PowerHook, pematian sensor, penulisan konfigurasi termal kosong dan pemaksaan arus/bypass fisik tidak disertakan. |
| Telemetri Manager | Aliran lokal Rust melalui `spawn`. `exec` menjadi cadangan. Grafik hanya menampilkan sampel terbaru. | Format JSON melewati jembatan KernelSU dan disalin saat diproses. Jalur shared memory Manager tidak digunakan. |
| HUD, Quick Settings dan terminal | Ringkasan, halaman Monitor, editor, impor dan cadangan dapat dibuka dari WebUI. | Tidak ada APK, overlay di atas game, tile, atau TUI interaktif. Tidak ada layanan jaringan. |
| Cadangan | Lima slot manual, lima cadangan otomatis dan maksimal lima salinan Tuning. Pemulihan memakai waktu salinan dan pemeriksaan revisi. | Salinan profil daya tidak mengubah ZRAM. Mode Game yang dipilih lewat Android disimpan oleh Android. |
| ZRAM | 4, 6, 8, 12 atau 24 GiB. Nilai awal 8 GiB. Otomatis mengutamakan LZ4K, lalu algoritma aktif yang valid, LZ4, atau pilihan driver pertama. Peringatan muncul untuk 12/24 GiB. | Penyiapan baru memerlukan swap tidak aktif. Jika konfigurasi yang sama sudah aktif, KYRO memeriksanya. Afinitas inti kecil berlaku untuk alat penyiapan. Kernel memilih inti saat kompresi berlangsung. Pembacaan satu halaman hanya untuk swap yang seluruhnya ZRAM. |
| TCP BBR | BBR dipilih jika kernel mendukungnya. Saat dimatikan, KYRO mencoba memulihkan algoritma sebelumnya untuk koneksi TCP baru. | Jika sistem sejak awal memakai BBR, mematikan sakelar tetap bisa menghasilkan BBR. Tidak mengubah UDP. |
| RAM Guard | Melaporkan sisa RAM 10% atau kurang. Jika MemAvailable tidak bisa dipakai, periksa PSI `some` 10 detik dengan ambang 5%. | Nonaktif secara bawaan. Pemantauan bisa memicu lonjakan beban CPU. Tidak menutup aplikasi atau membuang cache. |

## 75 entri Tuning

Jumlah ini berasal dari [tabel Rust](engine/src/catalog.rs). Dalam simulasi dengan semua berkas tersedia, 73 entri bisa diubah dan dua entri MAGT hanya bisa dibaca. **Angka ini bukan jumlah kontrol yang dijamin tersedia pada setiap 13T.** Kernel atau ROM bisa menggunakan nama lain, menolak penulisan, atau memberi format yang tidak dikenali.

| Kelompok | Jumlah | Isi |
|---|---:|---|
| CPU | 12 | Governor, frekuensi minimum, jeda naik dan turun untuk policy 0, 4, 7 |
| Penjadwalan | 7 | EAS serta Uclamp minimum, maksimum dan sensitivitas latensi untuk top-app dan foreground |
| Mali dan GED | 8 | Governor, frekuensi minimum, smart boost, boost, optimasi frame, margin, langkah dan tingkat boost |
| Memori dan penyimpanan | 7 | Governor DDR, batas bawah dan atas DDR, Turbo QoS, governor UFS, penskalaan dan jeda clock UFS |
| FPSGO dan GBE | 22 | FPSGO, FBT, FSTB, GBE, pemulihan frame, pemilihan inti, ambang FPS dan dua pembacaan arus MAGT |
| Sentuhan | 6 | Boost umum, top-app, foreground, mode game, THP Smooth dan pelepasan boost saat render |
| Memori virtual | 9 | Swappiness, statistik, watermark, pemadatan, cache, MGLRU, TTL, statistik penjadwal dan pembacaan awal VMA |
| Jaringan | 2 | TCP Fast Open dan autocorking |
| Pengisian | 2 | Ambang akhir pengisian dan batas arus |

## Memindahkan profil

[Parser aplikasi](engine/src/import.rs) menerima teks hingga 4 KiB. `powersave` menjadi Hemat dan `powersave+` menjadi Hemat+. `balanced` dan `performance` dipetakan ke Seimbang dan Performa. `fps` dan `refresh` menjadi target layar jika mode tersedia. `touch` atau `touch_boost` meminta mode sentuh yang didukung. `render_boost` meminta pengaturan thread render. Tinjau nama paket sebelum menyimpan. Setelan global seperti `DEFAULT_PROFILE`, `SCREEN_OFF_PROFILE` dan `APP_DEBOUNCE_MS` perlu dipilih melalui menu KYRO.

[Parser driver](engine/src/preset.rs) memakai [format profil Manager](https://github.com/JUANIMAN/PerfMTK-Manager/blob/44d6f1fe183cee97acf7eba408444fff1b6fce96/lib/features/perf_config/data/profile_conf_parser.dart). Ada 48 pasangan nama bagian dan kunci, termasuk beberapa nama lain untuk opsi yang sama. CPU juga menerima `GOVERNOR`, `MIN_FREQS`, `UP_RATE_LIMIT_US` dan `DOWN_RATE_LIMIT_US` dengan satu nilai atau tiga nilai berurutan untuk kelompok 0, 4 dan 7. Impor per aplikasi di Tuning hanya mengambil `gbe`, `dram_min` dan `uclamp_max` dari baris paket yang dipilih. Batas maksimum CPU dan GPU dapat dipilih di menu Kustom.

Contoh untuk mencoba dua alur impor dengan data tiruan di pratinjau.

```ini
com.example.arcade=performance;touch=game;render_boost=1;fps=120;gbe=1;uclamp_max=85
```

Contoh isi profil untuk menu Tuning.

```ini
[CPU]
UP_RATE_LIMIT_US="500 1000 250"
[GPU]
GED_SMART_BOOST=1
```

Isi berkas hanya dibaca sebagai data. Tinjau nilai yang didukung, hilangkan centang pada perubahan yang tidak diinginkan, lalu tekan **Terapkan**. Jika dua baris memberi nilai berbeda untuk kontrol yang sama, selesaikan konflik terlebih dahulu.

## Konflik dan batas

[Pengendali](module/lib/control.sh) memeriksa ID `HOS3_13T_Tweaks`, `femii-kernel-optimizer`, `perfmtk`, `thermal_engine_disabler_only`, `uperf`, `asoul_affinity_opt` dan `unity_affinity_opt`. Jika salah satunya aktif atau semua zona suhu yang bisa dibaca terdeteksi nonaktif, gunakan Monitor terlebih dahulu. ID lain belum tentu terdeteksi. Periksa modul aktif bila setelan sering berubah sendiri.

Seluruh pengujian menggunakan mesin pengembangan dan VM. [Laporan uji](TESTING.md) membedakan pemeriksaan biner, driver simulasi, pengukuran antarmuka, dan hal yang masih memerlukan Xiaomi 13T.
