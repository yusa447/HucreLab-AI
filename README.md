# HücreLab AI

## Overview

HücreLab AI is an AI-assisted web platform for 2D cell segmentation and H&E tissue analysis, developed by **Yuşa Tekdemir** for the **Web Design** course in the Department of Computer Engineering at **Istanbul Topkapi University**. It provides a local, reproducible interface for analyzing microscopy images, managing per-user results, and exporting structured outputs. The application UI itself is in Turkish.

## Features

- Cell segmentation and counting with **CellposeDINO** (`cpdino-vitb`)
- H&E tissue and nuclei analysis with **CellViT** (`CellViT-256-x40-AMP`)
- Built-in microscopy dataset gallery and sample browser
- Per-user PostgreSQL analysis history with PNG, CSV, and XLSX export
- Role-based authentication and admin dashboard
- Nabız 3D assistant (local FAQ mode by default; optional Gemini API) and optional Google Sign-In

## Tech Stack

HTML, CSS, JavaScript, Three.js, Node.js, Express, PostgreSQL, Python, FastAPI, PyTorch, and CUDA (with automatic CPU fallback when no NVIDIA GPU is available).

## Getting Started

Prerequisites: Windows 10/11 (64-bit), Node.js 24+, Python 3.11, Git, and PostgreSQL 17/18.

```bat
git clone https://github.com/yusa447/HucreLab-AI.git
cd HucreLab-AI
KURULUM.bat
BAŞLAT.bat
```

- `DURUM.bat` reports the live status of PostgreSQL, Express, FastAPI, Frontend, GPU/CPU, and model weights.
- `DURDUR.bat` safely stops only the services and isolated PostgreSQL cluster started by this project.

Internet access is required during initial setup to download dependencies, SHA-256-verified model weights, and datasets into `.local/`. Gemini API and Google Sign-In integrations are optional; the core application runs without them.

## Models and Datasets

| Resource | Role | Official Source |
| --- | --- | --- |
| **CellposeDINO** (`cpdino-vitb`) | Cell segmentation | [Hugging Face](https://huggingface.co/mouseland/cellpose-sam) · [Cellpose](https://github.com/MouseLand/cellpose) · [DINOv3](https://github.com/facebookresearch/dinov3) |
| **CellViT** (`CellViT-256-x40-AMP`) | H&E nuclei analysis | [Zenodo](https://zenodo.org/records/15094831/files/CellViT-256-x40-AMP.pth) · [CellViT-Inference](https://github.com/TIO-IKIM/CellViT-Inference) |
| **BBBC009v1** | 5 DIC images | [Broad Institute](https://bbbc.broadinstitute.org/BBBC009) |
| **BBBC039v1** | 200 fluorescence images | [Broad Institute](https://bbbc.broadinstitute.org/BBBC039) |
| **PanNuke** | 200 H&E patches | [Warwick](https://warwick.ac.uk/fac/cross_fac/tia/data/pannuke/) · [Hugging Face](https://huggingface.co/datasets/csmp-hub/pannuke) |
| **MoNuSeg 2018** | 33 valid patches | [MoNuSeg](https://monuseg.grand-challenge.org/Data/) |
| **CMU-1-Small-Region** | 1 technical preview | [OpenSlide](https://openslide.cs.cmu.edu/download/openslide-testdata/Aperio/CMU-1-Small-Region.svs) |

Pre-trained models are integrated unmodified for inference only; no model was trained from scratch.

## License and Acknowledgments

This project is strictly for educational and research use and does not provide medical diagnosis or clinical decision support. Third-party licenses, dataset terms, and asset attributions (including Three.js and the Blender-authored Nabız 3D mascot) are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). No separate project license has been assigned.

Developer: Yuşa Tekdemir — Istanbul Topkapi University, Computer Engineering.
