# Arsitektur KYRO Modules 3.0

Xiaomi 13T (aristotle), arm64, Android 13 ke atas, KernelSU. Desain ini memakai temuan dari [PerfMTK 17.3](https://github.com/JUANIMAN/PerfMTK/releases/tag/v17.3), [Manager 9.0.0](https://github.com/JUANIMAN/PerfMTK-Manager/releases/tag/v9.0.0) dan [KYRO Alpha 11](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/tree/190a3a1a710641d217ab7d90022c2dd978b8b1e1/Kyroo/v2). Alur yang bisa dibuktikan diadaptasi secara mandiri. Biner dan kebijakan vendor pihak ketiga tidak ikut dikemas.

## Jalur data

```mermaid
flowchart TD
  UI[WebUI statis] --> R[Antrean sampel terbatas]
  UI --> W[Satu antrean perubahan]
  R --> P[Rust membaca CPU GPU RAM ZRAM dan baterai]
  R --> D[Panel Android dan waktu presentasi frame]
  W --> L[Kunci tulis KernelSU]
  L --> A[Periksa konflik dan dukungan]
  A --> C[Rust memilih kebijakan dan memeriksa nilai]
  C --> V[Adapter kernel dan Android]
  V --> F[Baca balik dan simpan pemilik perubahan]
  F --> UI
  B[Boot selesai] --> L
  E[Pemantau Rust saat diperlukan] --> L
```

**WebUI.** HTML semantik, TypeScript yang dikompilasi ke JavaScript lokal dan CSS. KernelSU menyediakan jembatan `spawn` dan `exec`. Tampilan tetap merespons saat sampel belum selesai. Satu permintaan baca per jenis dan satu jalur tulis berseri. Revisi yang berubah membatalkan hasil baca lama. Tab tersembunyi menghentikan penjadwalan. Sampel kedaluwarsa mengosongkan nilai terkait. Tidak ada server, pustaka visual eksternal, analitik atau APK.

**Rust.** Satu ELF statis ARM64. Fungsi yang sering dipakai berjalan tanpa runtime asinkron. Batas panjang, argumen bertipe, satuan eksplisit, penyimpanan privat, pengecekan nilai lama dan pemulihan jika driver menolak. Sampel cepat membaca penghitung inti, GPU, memori dan baterai. Pembacaan layar, status suhu dan frame aplikasi punya siklus terpisah. Frame hanya dihitung dari timestamp presentasi lapisan aplikasi yang cocok. Tidak ada perkiraan dari Hz panel.

**Siklus hidup.** Tidak ada daemon telemetri permanen. Pemantau kebijakan berjalan sebagai satu proses saat fitur memerlukannya. Android mendeteksi aplikasi aktif melalui data aktivitas yang tersedia. Peristiwa perubahan konfigurasi dapat membangunkan pemantau. Ketika tidak ada aturan yang perlu dipantau, proses berakhir. Boot, pembaruan dan penghapusan menjaga ID kyroo_13t. Adapter BusyBox menangani integrasi settings, dumpsys, mode game, Goodix, ZRAM dan pemulihan konfigurasi lama.

## Batas kendali

1. Periksa konflik sebelum menulis. Jangan menjalankan dua pengendali yang mengubah frekuensi atau afinitas bersamaan. Sediakan pembacaan monitor saat modul hanya boleh membaca.
2. Utamakan aturan layar mati, lalu respons suhu, profil aplikasi dan profil dasar. Jika status suhu dipaksa, ganda atau bertentangan, jangan menaikkan permintaan layar yang tertunda.
3. Daftar kontrol lanjutan berasal dari tabel tetap. Profil menyimpan pilihan, bukan alamat berkas. Gunakan nilai yang didukung kernel. Simpan nilai awal, nilai hasil tulis dan sesi boot. Saat setelan berubah dari luar, jangan timpa saat pemulihan.
4. Pisahkan pengingat baterai, batas persentase driver, pengurangan arus, status input dan bypass fisik. Jangan menulis ke HAL, mematikan sensor atau menaikkan batas keselamatan. Pengaturan yang tidak bisa diverifikasi ditandai tidak tersedia.
5. Simpan konfigurasi, cadangan terbatas, data pemulihan dan penanda kesalahan terakhir. Jangan tulis riwayat sensor, daftar aplikasi yang dilihat, logcat atau log debug. Kegagalan dilaporkan ke WebUI. Log milik Android dan KernelSU tetap di luar kendali modul.

## Tampilan dan verifikasi

Gaya pengaturan HyperOS, huruf MiSans lokal dengan font sistem cadangan. Ringkasan RAM, ZRAM, laju panel, sentuhan dan suhu berada di bagian atas. Kontras dan angka tabular membantu membandingkan nilai. Animasi pendek memperjelas perubahan halaman, sakelar, grafik dan dialog. Hentikan animasi dekoratif bagi pengguna yang mengurangi gerakan. Bahasa Indonesia dan Inggris tersedia dari halaman utama.

Uji pada sistem berkas sementara, replay konfigurasi Alpha 11, sensor rusak, dua penulis, pembaruan yang gagal, pemulihan, telemetri tertunda dan alat pembaca tanpa perangkat. Verifikasi setiap ZIP dari ekstraksi baru. Prarilis sampai ada bukti pemasangan fisik. Kesesuaian fitur dan batas verifikasi dijelaskan di [FEATURES.md](FEATURES.md).

## Bagaimana kode ini dijalankan

| Komponen | Tanggung jawab |
|---|---|
| [app.ts](ui/app.ts) | Status halaman, tema, terjemahan, telemetri, sakelar, pergantian tab, penyaringan respons lama |
| [sheets.ts](ui/sheets.ts) | Dialog profil, aplikasi, impor, cadangan, Mode Game, suhu, ZRAM, TCP dan pemulihan. Dimuat saat pengguna membuka dialog. |
| [studio.ts](ui/studio.ts) | Tuning berbasis kemampuan perangkat. Dimuat ketika membuka Tuning atau pengaturan batas pengisian. |
| [kyroo.sh](module/kyroo.sh) | Memeriksa identitas perangkat dan argumen, memisahkan sampel dari transaksi, mengunci jalur tulis dan memanggil Rust |
| [main.rs](engine/src/main.rs) | Pemilihan operasi, akses direktori privat, batas panjang, deteksi konflik, penulisan atomik |
| [telemetry.rs](engine/src/telemetry.rs), [stream.rs](engine/src/stream.rs) | Pembacaan penghitung, validasi satuan, serialisasi dan pengiriman sampel |
| [frames.rs](engine/src/frames.rs), [session.rs](engine/src/session.rs) | Memilih SurfaceView, menghitung FPS dan distribusi jeda presentasi, menampung hasil sesi sementara |
| [watch.rs](engine/src/watch.rs), [policy.rs](engine/src/policy.rs) | Mendeteksi perpindahan aplikasi, menunggu hingga stabil, memilih profil serta mengevaluasi status suhu |
| [catalog.rs](engine/src/catalog.rs), [tune.rs](engine/src/tune.rs) | Mencocokkan kontrol dengan driver, memilih urutan tulis, memvalidasi kepemilikan dan memulihkan perubahan |
| [generate.rs](engine/src/generate.rs), [import.rs](engine/src/import.rs), [preset.rs](engine/src/preset.rs) | Membuat usulan profil dan meninjau data PerfMTK |
| [Adapter BusyBox](module/lib/) | Android settings, dumpsys, Goodix, afinitas thread, pembatas frekuensi, swap dan kompatibilitas konfigurasi lama |

### Saat WebUI dibuka

1. WebUI meminta konfigurasi dan daftar kemampuan. Setelah itu, pembacaan sensor cepat dan pembacaan panel yang lebih lambat berjalan terpisah.
2. Jalur cepat mengutamakan satu proses Rust dengan keluaran JSON per baris. Interval sasaran 1.000 ms pada halaman biasa dan 850 ms di Monitor. Jika `spawn` gagal atau tidak memberi respons dalam 2,8 detik, pembacaan beralih ke `exec`. Nilai CPU per inti memerlukan selisih dua sampel yang valid.
3. Pembacaan panel berjarak sekurangnya empat detik. Permintaan ini juga memperpanjang izin aliran sampel melalui soket Unix lokal. Aliran berhenti jika izin tidak diperbarui selama 12 detik. Permintaan panel ringkas tidak mengulangi pemindaian CPU, GPU atau baterai.
4. Grafik memegang maksimal 32 titik per seri. Hanya grafik untuk halaman yang terlihat yang digambar. Saat WebUI disembunyikan, halaman menghentikan jadwal pembacaan, mengosongkan grafik dan membatalkan animasi. Saat dibuka kembali, WebUI meminta data baru.
5. Uji game yang dimulai pengguna memiliki siklus sendiri. Maksimal satu pekerjaan pengukuran berjalan pada saat yang sama. Pengukur menunggu perintah, hasil atau jadwal berikutnya lewat `poll`. Ringkasan dipertahankan di memori sampai kedaluwarsa atau dihapus.

### Saat satu sakelar berubah

Sakelar menampilkan pilihan pengguna terlebih dahulu dan menandai status sibuk. WebUI mengirim perubahan tunggal melalui antrean tulis. Pembacaan sensor yang sudah berjalan tidak menahan transaksi. Jika pilihan yang sama diketuk berulang kali saat permintaan pertama masih berlangsung, hanya perubahan terakhir yang masih menunggu untuk sakelar itu yang dibutuhkan. Kegagalan memicu pembacaan konfigurasi ulang. Angka di Monitor tetap berasal dari sensor.

Proses pemantau, transaksi pengguna dan proses boot berbagi `write.lock`. Pemeriksaan rutin boleh melewatkan satu siklus ketika ada transaksi lain. Boot, reset, pengaturan ZRAM dan penghapusan menunggu kunci hingga 12 detik. Ini mencegah hilangnya permintaan penghapusan ketika pemantau baru saja menyelesaikan reset.

### Saat game dibuka

Pemantau Rust berjalan hanya jika ada pengaturan yang memerlukan pemeriksaan berulang atau pemulihan. Satu `monitor.lock` mencegah dua pemantau bekerja bersamaan. Soket lokal memberi tahu saat setelan berubah. Apabila soket tidak tersedia, pemantau memakai interval terbatas. Jika aturan aplikasi kosong, pemantau tidak membaca aplikasi di latar depan.

Aturan layar mati dan respons suhu yang dinyalakan pengguna mendapat prioritas. Untuk Tuning, urutan penggabungan dari yang paling umum adalah setelan global, profil daya aktif, lalu profil aplikasi. Jika layar mati atau respons suhu berlaku, pengaturan performa lanjutan yang relevan dijeda. Sistem tetap menentukan batas suhu dan daya. Perubahan dari luar yang terdeteksi saat pemeriksaan menghentikan pengelolaan nilai itu hingga pengguna memilih ulang.

### Data yang tetap ada setelah WebUI ditutup

- Data privat modul berada di `/data/adb/kyroo_13t`. Direktori ini memakai mode 0700. Berkas privat baru memakai 0600. Di dalamnya ada konfigurasi, cadangan, identitas boot, data pemulihan, status aktif dan penanda kendala.
- Sebelum menulis perubahan Tuning, Rust merekam nilai awal dan nilai tujuan di `studio.pending`. Setelah driver mengonfirmasi semua nilai, konfigurasi disimpan lewat penggantian berkas `studio.json`. Proses pemulihan hanya membatalkan perubahan yang masih cocok dengan transaksi dan sesi boot.
- Pilihan aplikasi dan identitas yang diperlukan untuk memulihkan afinitas thread dapat tersimpan. Modul tidak menyimpan riwayat aplikasi yang dibuka, grafik, hasil sesi game atau log diagnostik berkelanjutan. Pilihan bahasa disimpan oleh WebView. Android dan KernelSU memiliki pencatatan sendiri.

## Ruang lingkup paket

Biner ARM64 statis memakai Rust dan musl. Kode KYRO melarang `unsafe`. Fitur `testbed` menyediakan direktori tiruan saat pengujian debug dan ditolak saat kompilasi rilis. Berkas pratinjau dibuat dari HTML/CSS/JS yang sama, dengan jembatan tiruan terpisah. Skrip [package.py](package.py) hanya memasukkan berkas yang tercantum secara eksplisit dalam ZIP pemasangan dan ZIP sumber. [Prosedur verifikasi](TESTING.md) mencakup ekstraksi baru dan pengujian biner dari ZIP.
