<div align="center">

# Jetson Orin NX VNC Client 

**NVIDIA Jetson Orin NX için Electron tabanlı masaüstü VNC, SSH, SFTP ve Wi-Fi yönetim istemcisi.**

**Electron-based desktop VNC, SSH, SFTP, and Wi-Fi management client for NVIDIA Jetson Orin NX.**

![Electron](https://img.shields.io/badge/Electron-42-47848F?logo=electron&logoColor=white)
![noVNC](https://img.shields.io/badge/noVNC-1.7-2B6CB0)
![SSH2](https://img.shields.io/badge/SSH2-1.17-76B900)
![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)
[![CI](https://github.com/cerenyalcnkaya01/jetson-vnc-client/actions/workflows/ci.yml/badge.svg)](https://github.com/cerenyalcnkaya01/jetson-vnc-client/actions/workflows/ci.yml)

**🌐 Dil / Language:** [🇹🇷 Türkçe](#-türkçe) · [🇬🇧 English](#-english)

</div>

---

## 🇹🇷 Türkçe

### Genel Bakış

**Jetson Orin NX VNC Client**, NVIDIA Jetson cihazlarınıza USB-C L4T ağı veya yerel ağ (LAN) üzerinden tek pencereden bağlanmanızı sağlayan modern bir masaüstü uygulamasıdır. Arka planda SSH oturumu açarak ekran sunucusunu otomatik algılar, yerleşik bir WebSocket–TCP proxy üzerinden **noVNC** ile yüksek çözünürlüklü uzak masaüstü sunar.

### Özellikler

- **USB-C (`192.168.55.1` L4T) ve LAN Bağlantısı:** Doğrudan USB-C köprüsü veya yerel ağ IP'si ile hızlı SSH/VNC bağlantısı.
- **Otomatik X11 / Wayland / GDM Algılama:** Aktif ekran soketlerini ve `Xauthority` dosyalarını otomatik keşfedip `x11vnc` sunucusunu başlatır.
- **WebSocket–TCP VNC Proxy:** Yerleşik `ws` proxy katmanı üzerinden **noVNC** istemcisini güvenle besler.
- **SFTP Sürükle-Bırak Dosya Transferi:** Dosyaları pencereye sürükleyip bırakarak ilerleme göstergesiyle Jetson'a gönderin.
- **Wi-Fi Yöneticisi:** Ağ tarama, bağlantı durumu / internet kontrolü ve arayüzden Wi-Fi ağına bağlanma.
- **Uzaktan Güç Kontrolü:** Tek tıkla güvenli yeniden başlatma (`reboot`) ve kapatma (`shutdown`) ile yerel pano senkronizasyonu.

### Kurulum ve Kullanım

```bash
npm install
npm start
```

Windows için `Kurulum.bat` ve `Jetson_VNC_Baslat.bat` yardımcı betikleri de dahildir.

### Tanılama Betikleri

`diagnose.js` ve `debug_ssh.js` betikleri ortam değişkenleri üzerinden yapılandırılır. Örnek şablon için [.env.example](.env.example) dosyasına bakın:

```bash
JETSON_HOST=192.168.55.1 JETSON_USER=nvidia JETSON_PASS=your_password node diagnose.js
```

> **Not:** `JETSON_PASS` tanımlı değilse tanılama betikleri güvenlik gereği hata mesajıyla sonlanır.

### Sözdizimi Kontrolü

```bash
npm test
```

### Lisans

Bu proje **GNU General Public License v3.0 (GPL-3.0)** kapsamında lisanslanmıştır. Ayrıntılar için [LICENSE](LICENSE) dosyasına bakın.

---

## 🇬🇧 English

### Overview

**Jetson Orin NX VNC Client** is a desktop application for managing NVIDIA Jetson devices over USB-C L4T networking or LAN from a single window. It opens an SSH session, automatically detects the active display server, and streams a high-resolution **noVNC** desktop over an embedded WebSocket–TCP proxy.

### Features

- **USB-C (`192.168.55.1` L4T) & LAN Connectivity:** Connect effortlessly over the direct USB-C gadget network or any local IP address.
- **Automatic X11 / Wayland / GDM Detection:** Discovers active display sockets and `Xauthority` files automatically before launching `x11vnc`.
- **WebSocket–TCP VNC Proxy:** Built-in `ws` proxy bridging TCP VNC traffic directly into **noVNC**.
- **SFTP Drag-and-Drop Transfers:** Drop files onto the window to upload them to your Jetson with live progress feedback.
- **Wi-Fi Manager:** Scan nearby networks, inspect Wi-Fi/internet status, and connect directly from the UI.
- **Remote Power Control:** One-click reboot and shutdown controls, plus native clipboard synchronization and fullscreen mode.

### Setup & Usage

```bash
npm install
npm start
```

Windows helper scripts (`Kurulum.bat` and `Jetson_VNC_Baslat.bat`) are also included.

### Diagnostics Scripts

`diagnose.js` and `debug_ssh.js` read credentials from environment variables. See [.env.example](.env.example) for the template:

```bash
JETSON_HOST=192.168.55.1 JETSON_USER=nvidia JETSON_PASS=your_password node diagnose.js
```

> **Note:** Both scripts exit with an error if `JETSON_PASS` is not set, avoiding hardcoded credentials.

### Syntax Check

```bash
npm test
```

### License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for details.
