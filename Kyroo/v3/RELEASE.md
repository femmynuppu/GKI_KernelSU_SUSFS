# KYRO Modules 3.0.0 Alpha 1

## Berkas

- KYRO-Modules-13T-v3.0.0-alpha.1.zip adalah modul KernelSU yang dipasang.
- KYRO-Modules-13T-v3.0.0-alpha.1-source.zip adalah kode, tes dan biner ARM64 terverifikasi.
- KYRO-Modules-Preview.html adalah preview offline. Banner Simulasi selalu terlihat.
- SHA256SUMS berisi hash keempat berkas rilis.

Tag GitHub adalah kyro-v3.0.0-alpha.1. Rilis prarilis ini tidak memasang APK dan tidak mengubah kernel image.

## Perubahan utama

- Nama modul menjadi KYRO Modules dengan ID tetap kyroo_13t agar pembaruan v2 bisa dikenali.
- Rust statis ARM64 menjadi inti telemetri, generator, kebijakan, pemantau, pengukur frame, import dan Tuning.
- WebUI memakai KernelSU spawn untuk aliran lokal dengan fallback exec. Dialog berat dimuat saat pertama dibuka. Bahasa Indonesia dan Inggris, tema terang dan gelap, MiSans lokal jika tersedia.
- Profil, refresh rate, touch, render thread, CPU, GPU, DDR, UFS, FPSGO, GBE, VM, MGLRU, TCP, ZRAM, pengisian dan backup menggunakan adapter yang memeriksa dukungan serta baca balik.
- Pemeriksaan konflik, jurnal pemulihan, lock transaksi, validasi boot ID, penghapusan stream dan pemantau, CSP ketat, tanpa jaringan dan tanpa log modul berkelanjutan.

## Batas rilis

Rilis ini tidak memuat daemon PerfMTK, hook PowerHAL, pematian Thermal HAL atau sensor, bypass fisik charger, penulisan IRQ/cpuset global, penonaktifan SELinux, penyamaran root, APK, vendor blob atau font proprietary.

Fitur yang memiliki nama serupa dinilai dari jalur kode yang disertakan. Validasi driver di Xiaomi 13T belum dilakukan pada rilis ini. Gunakan hanya satu pengendali performa aktif.
