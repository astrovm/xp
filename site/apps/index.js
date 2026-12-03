import { defineLazyApplication } from "./core/lazy-application.js";
import { accessoryApplications } from "./catalog/accessories.js";
import { systemToolApplications } from "./catalog/system-tools.js";
import { systemApplications } from "./catalog/system-applications.js";
import { createApplicationRegistry } from "./core/registry.js";
import { createAviPreviewDecoder } from "./core/avi-preview-client.js";
import { createTiffPreviewDecoder } from "./core/tiff-preview-client.js";
import { pictureViewerApplication } from "./picture-viewer/index.js";
import { applicationMetadata as paintMetadata } from "./paint/metadata.js";
const paintApplication = defineLazyApplication(paintMetadata, () =>
  import("./paint/index.js").then((module) => module.paintApplication),
);
import { applicationMetadata as notepadMetadata } from "./notepad/metadata.js";
const notepadApplication = defineLazyApplication(notepadMetadata, () =>
  import("./notepad/index.js").then((module) => module.notepadApplication),
);
import { applicationMetadata as minesweeperMetadata } from "./minesweeper/metadata.js";
const minesweeperApplication = defineLazyApplication(minesweeperMetadata, () =>
  import("./minesweeper/index.js").then(
    (module) => module.minesweeperApplication,
  ),
);
import { applicationMetadata as freecellMetadata } from "./freecell/metadata.js";
const freecellApplication = defineLazyApplication(freecellMetadata, () =>
  import("./freecell/index.js").then((module) => module.freecellApplication),
);
import { applicationMetadata as solitaireMetadata } from "./solitaire/metadata.js";
const solitaireApplication = defineLazyApplication(solitaireMetadata, () =>
  import("./solitaire/index.js").then((module) => module.solitaireApplication),
);
import { applicationMetadata as spiderMetadata } from "./spider-solitaire/metadata.js";
const spiderApplication = defineLazyApplication(spiderMetadata, () =>
  import("./spider-solitaire/index.js").then(
    (module) => module.spiderApplication,
  ),
);
import { applicationMetadata as calculatorMetadata } from "./calculator/metadata.js";
const calculatorApplication = defineLazyApplication(calculatorMetadata, () =>
  import("./calculator/index.js").then(
    (module) => module.calculatorApplication,
  ),
);
import { applicationMetadata as heartsMetadata } from "./hearts/metadata.js";
const heartsApplication = defineLazyApplication(heartsMetadata, () =>
  import("./hearts/index.js").then((module) => module.heartsApplication),
);
import { applicationMetadata as pinballMetadata } from "./pinball/metadata.js";
const pinballApplication = defineLazyApplication(pinballMetadata, () =>
  import("./pinball/index.js").then((module) => module.pinballApplication),
);

export const applicationRegistry = createApplicationRegistry([
  ...accessoryApplications,
  ...systemToolApplications,
  ...systemApplications,
  calculatorApplication,
  freecellApplication,
  heartsApplication,
  minesweeperApplication,
  solitaireApplication,
  spiderApplication,
  notepadApplication,
  paintApplication,
  pictureViewerApplication,
  pinballApplication,
]);

window.XPDialogs.setAviPreviewDecoder(createAviPreviewDecoder());
window.XPDialogs.setTiffPreviewDecoder(createTiffPreviewDecoder());
window.AstroShellApplications.install(applicationRegistry);
