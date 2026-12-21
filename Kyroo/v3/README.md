# KYRO Modules 3.0 Alpha 1

**Xiaomi 13T · aristotle · Android 13 ke atas · ARM64 · KernelSU**

Pilih profil untuk tiap game, pantau beban CPU dan GPU, lalu cek apakah laju layar benar-benar mengikuti target. Semua kontrol ada di WebUI KernelSU. Kamu tidak perlu memasang APK pendamping atau mengganti kernel untuk mencoba KYRO jika KernelSU sudah berjalan.

**Status prarilis.** Biner ARM64 sudah dijalankan di mesin virtual Linux dengan driver tiruan. Pemasangan di Xiaomi 13T, respons sentuhan, FPS game dan konsumsi baterai masih perlu diuji langsung.

[Unduh ZIP modul](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/releases/download/kyro-v3.0.0-alpha.1/KYRO-Modules-13T-v3.0.0-alpha.1.zip) · [Kode sumber KYRO](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/releases/download/kyro-v3.0.0-alpha.1/KYRO-Modules-13T-v3.0.0-alpha.1-source.zip) · [Pratinjau HTML](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/releases/download/kyro-v3.0.0-alpha.1/KYRO-Modules-Preview.html) · [SHA-256](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/releases/download/kyro-v3.0.0-alpha.1/SHA256SUMS)

<p>
  <img src="qa/home.png" width="32%" alt="Simulasi halaman Pengaturan dengan indikator RAM dan ZRAM">
  <img src="qa/tuning.png" width="32%" alt="Simulasi Tuning dengan pilihan profil dan kelompok driver">
  <img src="qa/monitor.png" width="32%" alt="Simulasi Monitor dalam tema gelap dengan FPS dan waktu frame">
</p>

Unduh pratinjau lalu buka di browser. Semua angka di sana berasal dari simulasi. Kamu bisa mencoba kedua bahasa, melihat pergantian tema dan meninjau profil tanpa mengubah setelan ponsel.

## Mulai dari sini

1. Jika sudah memakai KYRO, catat setelan penting dan simpan profil lama. Untuk kembali ke versi terdahulu dengan mudah, simpan juga [ZIP Alpha 11](https://github.com/femmynuppu/GKI_KernelSU_SUSFS/tree/190a3a1a710641d217ab7d90022c2dd978b8b1e1/Kyroo/v2).
2. Nonaktifkan modul lain yang mengatur frekuensi, suhu atau penempatan thread. Mulai ulang ponsel agar modul lama berhenti. [Lihat daftar konflik](FEATURES.md#konflik-dan-batas).
3. Di KernelSU Manager, buka **Modul** dan pilih `KYRO-Modules-13T-v3.0.0-alpha.1.zip`. ZIP dengan akhiran `-source.zip` berisi kode dan alat pengujian. Arsip otomatis GitHub memuat seluruh proyek GKI.
4. Mulai ulang, lalu buka **KYRO Modules → WebUI**. Periksa **Monitor**. Tanda `–` berarti data belum tersedia. Mulai dari profil **Bawaan** sebelum mengubah satu setelan.
5. Untuk mengukur FPS, tambahkan game di **Pengaturan → Profil per aplikasi**. Buka **Monitor → Uji game 90 detik**, pilih game, lalu buka game itu. Kembali ke Monitor dalam 4 menit 30 detik sejak tes dimulai. Hasil hanya disimpan di RAM.

## Pilih sesuai kebutuhan

| Tujuan | Lokasi | Yang perlu diperhatikan |
|---|---|---|
| Memilih 60, 90, 120 atau 144 Hz | Pengaturan → Refresh rate | Tekan **Terapkan** sekali. Bandingkan target dengan SurfaceFlinger di Monitor. HyperOS bisa memilih mode lain. |
| Mengatur sentuhan | Pengaturan → Sentuhan 480 Hz | Hanya tersedia saat pengendali Goodix dikenali. Angka di header mengikuti laporan driver. |
| Mengatur CPU dan GPU | Pengaturan → Batas CPU dan GPU | Pilih dari tabel frekuensi perangkat, atau gunakan **Buat profil otomatis**. |
| Mengatur penjadwalan dan driver | Tuning → Berlaku untuk | Pilih semua profil, satu profil daya, atau satu aplikasi. Opsi mengikuti dukungan perangkat. |
| Memindahkan aturan PerfMTK | Pengaturan → Profil per aplikasi → Impor dari PerfMTK | Tempel isi `app_profiles.conf`, tinjau tiap aturan, lalu pilih yang ingin disimpan. |
| Memindahkan setelan driver | Tuning → Impor setelan PerfMTK | Tempel profil `.conf`. Untuk GBE, DDR atau Uclamp per game, pilih aplikasinya dahulu dan tempel `app_profiles.conf`. |
| Memeriksa daya | Baterai | Pengingat, batas pengisian dan arus adalah tiga pengaturan berbeda. |
| Mengatur ZRAM | Pengaturan → ZRAM | Mulai dari 8 GiB. KYRO tidak mematikan swap aktif untuk memaksakan perubahan. |

## Pemulihan

**Muat profil sebelumnya** mengembalikan pilihan performa terakhir. Untuk membatalkan penyesuaian driver, buka Tuning dan pilih **Ikuti sistem**, atau muat cadangan Tuning. **Pulihkan setelan awal** mengembalikan nilai yang masih dikelola KYRO. Perubahan dari sistem dipertahankan saat terdeteksi. Cadangan Tuning tetap tersedia setelah reset. Android menyimpan Mode Game secara terpisah. Swap yang sedang dipakai tetap aktif sampai ponsel dimulai ulang.

Jika terjadi masalah, hentikan pengujian dan nonaktifkan modul di KernelSU Manager, lalu mulai ulang ponsel. Untuk berpindah versi, pulihkan setelan saat KYRO masih aktif. Hapus modul, mulai ulang, kemudian pasang versi pilihanmu. Penghapusan normal membersihkan cadangan internal. ID `kyroo_13t` tetap sama agar KernelSU mengenali pembaruan dari v2.

## Untuk pengembang

[Arsitektur dan siklus hidup](ARCHITECTURE.md) · [Pemetaan fitur PerfMTK](FEATURES.md) · [Build, pengujian, dan angka pengukuran](TESTING.md) · [Catatan rilis](RELEASE.md)

**English.** KYRO Modules is an APK-free KernelSU module for the Xiaomi 13T. Install the module ZIP in KernelSU Manager, restart, then open the module WebUI. The English flag switches the interface language. The offline preview uses simulated data. This alpha has been tested on a host and an ARM64 Linux VM. Hardware support, Android memory use and gaming performance remain unverified. Use only one performance controller at a time.

## Kredit

**femmynuppu** dan kontributor KYRO Modules. Terima kasih kepada **@femii2** untuk femii2_extended_13T, **JUANIMAN** untuk [PerfMTK](https://github.com/JUANIMAN/PerfMTK) dan [PerfMTK Manager](https://github.com/JUANIMAN/PerfMTK-Manager), **Kyroo** untuk HyperTweaks, **Ukriu** untuk HyperUnlock, **Nvdorman** untuk HyperCharge, serta **yc9559** dan **yinwanxi** untuk referensi [Uperf](https://github.com/yinwanxi/Uperf-Game-Turbo/releases). Terima kasih juga kepada pengembang [KernelSU](https://kernelsu.org/guide/module-webui.html), Android, Linux, MediaTek dan [MiCode](https://github.com/MiCode/Xiaomi_Kernel_OpenSource/tree/bsp-aristotle-s-oss).

[Lisensi proyek](module/LICENSE) dan [pemberitahuan komponen pihak ketiga](module/NOTICE) ikut dalam ZIP. KYRO menggunakan MiSans jika font itu tersedia di sistem. Paket ini tidak menyertakan font Xiaomi, biner PerfMTK, APK atau skrip modul pihak ketiga.
