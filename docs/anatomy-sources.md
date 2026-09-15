# Anatomy and data sources

Register of every external dataset and reference this project uses. **Nothing may
enter the repository without a row here.**

Format: SOURCE / URL / LICENSE / ATTRIBUTION / MODEL-DATASET / PURPOSE

---

## 1. Installed assets

### Full-body anatomical model — **NOT INSTALLED**

| Field | Value |
|---|---|
| SOURCE | Not yet installed |
| URL | — |
| LICENSE | — |
| ATTRIBUTION | — |
| MODEL/DATASET | Expected at `models/human-body.glb` |
| PURPOSE | Skin, muscles, skeleton and organ layers; the body the vascular system registers to |

The scene loads `models/human-body.glb` and renders an explicit notice when it is
absent. **It does not substitute a procedural body.** A humanoid assembled from
spheres, capsules or lofted profiles does not resemble human anatomy, and shipping
one as the body would misrepresent the model. That placeholder has been removed.

**Required properties for a candidate model**

- Full body, skull to toe tips, including face, hands with fingers, and feet with toes
- Anatomical proportions
- Internal organs, and ideally skeleton and muscle layers as separable meshes
- GLTF/GLB, or convertible to it
- Licence confirmed to permit this use (see §2)

**Expected install path**

```
models/human-body.glb
```

Mesh naming should hint at the layer (`skin`, `muscle`, `bone`/`skeleton`, organ
names). Classification is keyword-based in `src/lib/anatomy/manifest.ts`
(`layerForNodeName`); it matches substrings and falls back to `organs`.

### Heart — `models/VH_M_Heart.glb` — ⚠️ PROVENANCE UNKNOWN

| Field | Value |
|---|---|
| SOURCE | **UNRECORDED** |
| URL | none recorded |
| LICENSE | **UNKNOWN** |
| ATTRIBUTION | **UNKNOWN** |
| MODEL/DATASET | 4 071 500 bytes. Parsed glTF header: 1 scene, 18 nodes, 14 meshes, 1 material, **0 images, 0 textures, 0 animations** |
| PURPOSE | Heart anatomy on `/`, `/twin` and the legacy viewer |

Verified: no `copyright` field in the glTF `asset` block, no licence string anywhere
in the binary, no attribution record in the repository. Mesh names carry a `VH_M_`
prefix and extras carry UBERON ontology ids, which points at a Visible Human–derived
dataset, but which one is unrecorded.

NLM Visible Human data is public domain; that does **not** make this file public
domain, because a third party's mesh extraction and retopology is a derivative work
with its own authorship. **Do not ship publicly until traced or replaced.**

`models/heart.glb` is byte-identical (same SHA-256 `b1237e7e…44c70`).

---

## 2. Candidate sources (evaluated, not adopted)

| Source | URL | License | Attribution | Model/Dataset | Purpose |
|---|---|---|---|---|---|
| **BodyParts3D** | https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html | **CC BY-SA 2.1 Japan** — attribution **and share-alike** | Cite: Mitsuhashi N, Fujieda K, Tamura T, Kawamoto S, Takagi T, Okubo K. *BodyParts3D: 3D structure database for anatomical concepts.* Nucleic Acids Res. 2009 Jan;37(Database issue):D782-5. | ~5 000+ structures keyed to FMA ontology concepts; OBJ, one file per structure | Primary candidate for organs, skeleton and muscle layers. Requires assembly — it ships as many separate parts, not one body |
| **Z-Anatomy** | https://github.com/Z-Anatomy/Models-of-human-anatomy | **CC BY-SA 2.1 Japan** (inherited) | Credit Z-Anatomy and BodyParts3D; cite the BodyParts3D paper | Hundreds of `.obj` structures, reorganised to Terminologia Anatomica 2, retopologised and labelled | Preferred practical source: already cleaned, named to a modern standard and split per structure |
| **NLM Visible Human Project** | https://www.nlm.nih.gov/research/visible/visible_human.html | **Public domain** (the image data) | NLM requests acknowledgement | Cryosection, CT and MRI cross-sections of one male and one female cadaver | Anatomical reference and validation. **Image data, not meshes** — any geometry built from it is our own derivative |
| **NIH 3D** | https://3d.nih.gov | Varies per model; many public domain / CC0 | Per model | Mixed anatomical STL/OBJ | Secondary source for individual structures |

### ⚠️ The share-alike constraint

**Both viable whole-body sources are CC BY-SA**, which is viral: any derivative must
also be released under CC BY-SA 2.1 JP. This is a **product-level decision that must
be made before geometry is embedded**, not after. If the project is intended to be
closed-source or commercially licensed, this is blocking.

---

## 3. Physiological reference values

Numeric constants in `src/lib/physiology/reference.ts`, each with a source comment in
code. Not geometry.

| Quantity | Value used | Basis |
|---|---|---|
| Resting cardiac output | ~5 000 mL/min | Standard adult resting physiology |
| Resting distribution | splanchnic 27 %, kidneys 20 %, muscle 15 %, brain 13 %, skin 9 %, bone 5 %, coronary 4 % | Standard cardiac-output distribution |
| Perfusion rates | kidney ~400, heart ~80, brain ~52, liver ~100, skin ~10, resting muscle ~3 mL/100 g/min | Published organ blood-flow tables |
| Peak systolic velocities | ascending aorta 150–175; distal aorta/iliac 100–150; carotid/brachial/superficial femoral 80–110; intracranial 60–100 cm/s | Doppler reference ranges |
| Vessel calibres | aorta 25→18 mm, common carotid 7 mm, MCA 3.5 mm, renal 6 mm, SFA 6.5 mm, dorsalis pedis 2.2 mm | Published normal arterial diameters |
| Blood viscosity / density | 3.5 mPa·s at 37 °C, Hct ~45 %; 1 060 kg/m³ | Standard haemorheology |
| Poiseuille relation | R ∝ 8ηL/πr⁴ — a 50 % diameter reduction is a 16× segment resistance | Textbook haemodynamics |
| Critical stenosis | <50 % silent, 50–69 % moderate, ≥70 % flow-limiting | Accepted severity bands |
| Carotid–femoral PWV | ~6–8 m/s young adults, rising with age, >10 m/s abnormal | Published reference values |
| Stenosis resistance | linear (Poiseuille) + quadratic (turbulent) | The quadratic term dominates in severe lesions. The orifice **coefficient** in `stenosis.ts` is calibrated to reproduce the severity bands above, not derived from first principles, and is labelled as such in code |

**Validated:** the solver reproduces kidney 331–393, brain 46–55, heart 66–79 and
resting muscle 3.1 mL/100 g/min, and 50/70/90 % renal artery stenosis yields
94 %/69 %/3 % of baseline flow with contralateral compensation. Checks live in
`scratch/verify_physiology.ts`.

---

## 4. The vascular network

`src/lib/physiology/vessels.ts` — 113 vessels with authored centrelines in body
centimetres, calibrated against the published calibres and flow shares above.

This is **authored, idealised anatomy**, not a specific human and not scan-derived.
It is independently checkable against the cited references, which is why it is kept
distinguishable in the data model from imported geometry (`anatomy_versions.kind`
is `authored` or `derived`).

---

## 5. Rules for adding a source

1. Confirm the licence permits the intended use (especially commercial).
2. Record it here **before** the file enters the repository.
3. Store the licence text alongside the asset.
4. Record the processing performed, so the derivative is reproducible.
5. If the licence is share-alike, get an explicit decision on propagation first.
6. If the licence is unknown, the asset does not ship.
