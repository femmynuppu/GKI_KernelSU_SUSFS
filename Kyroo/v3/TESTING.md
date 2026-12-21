# Pengujian KYRO Modules

Semua perintah di bawah berjalan tanpa ADB, APK atau ponsel. Direktori tiruan hanya dipakai oleh fitur testbed debug. Biner yang diuji dari modul adalah ELF ARM64 statis.

## Gerbang offline

sh tests/verify.sh menjalankan:

- cargo fmt, Clippy dengan dan tanpa testbed, 25 unit test Rust dan build lintas ARM64
- ShellCheck dan pemeriksaan sintaks seluruh skrip
- installer, telemetri, konflik, profil, ZRAM, TCP, thermal, afinitas, backup, generator dan bridge Rust–shell
- pengujian WebUI lokal dengan Playwright di delapan lebar layar, dua bahasa dan dua tema
- 404 interaksi dialog dan kontrol di preview, 45 panggilan bridge ujung ke ujung
- pembandingan antrean sakelar dengan jembatan tiruan yang menahan pembacaan sampai 800 ms
- pengecekan KAM jika alat itu tersedia

tests/packaging.py memeriksa daftar ZIP, izin executable, checksum, header ELF, ekstraksi ke direktori baru dan penolakan berkas yang tidak ada di allowlist.

## VM ARM64

tests/arm64/launch.sh tersedia pada Apple silicon dengan Virtualization.framework. Skrip mengambil kernel Alpine dan BusyBox yang hash-nya dipatok, membuat initramfs tanpa jaringan atau disk, lalu menjalankan ZIP dari awal. REPEATS=5 sudah lulus untuk KYRO Modules.

Hasil terakhir KYRO Modules:

- VmRSS pemantau sekitar 688 KiB, PSS sekitar 684 KiB pada Alpine Linux 6.18 ARM64. Stream sementara sekitar 752 KiB dan sesi game sekitar 684 KiB.
- Satu pemantau tetap hidup saat dibutuhkan. Stream, sesi dan kunci pemulihan berhenti setelah halaman atau modul ditutup.
- reset yang sengaja menunggu kunci tulis lulus, pemulihan nilai, pergantian aplikasi, import profil, TCP BBR dan penghapusan modul lulus.
- ZIP Alpha 11 pembanding menjalankan baseline di VM, dengan PSS pemantau sekitar 950 KiB dan RSS sekitar 1.428 KiB. Angka ini pembanding pada kernel tiruan yang sama, bukan konsumsi ponsel.

## Angka yang tidak boleh dibaca sebagai hasil perangkat

Benchmark JS dijalankan di Chromium 160 pada macOS arm64 dengan jembatan tiruan. Konfirmasi sakelar KYRO sekitar 27 ms ketika pembacaan lain ditahan 800 ms. Alpha 11 ikut diukur pada harness yang sama dan tertahan sekitar 829 ms. Angka itu mengukur antrean UI dan callback simulasi.

Heap Chromium KYRO sekitar 1,45 MiB saat awal dan 1,50 MiB setelah 2.550 perpindahan tab. Alpha 11 sekitar 1,44 MiB dan 1,46 MiB pada harness yang sama. WebUI KYRO memiliki lebih banyak panel, sehingga hasil ini bukan klaim RAM Android yang lebih rendah.

## Yang masih harus diuji di Xiaomi 13T

- ZIP dipasang melalui KernelSU, boot dan uninstall
- mode refresh rate 60, 90, 120 dan 144 Hz pada HyperOS build pengguna
- angka sentuhan Goodix, SurfaceFlinger dan FPS game
- dukungan nama sysfs yang berbeda, ZRAM LZ4K, TCP BBR, GBE, GED, FSTB, DVFSRC, UFS dan charge driver
- suhu, pengisian, kesehatan baterai dan masa pakai
- bank app, SafetyNet atau Play Integrity. KYRO tidak mengubah SELinux atau menyembunyikan root

Jika driver tidak menyediakan nilai, KYRO menampilkan tanda "–" dan melewati penulisan. Jangan memaksa kontrol vendor yang tidak terbaca.
