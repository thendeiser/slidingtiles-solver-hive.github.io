/* refgrid6.js - reference board grid rows 49-56 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter.
 * Updated for the Winterfest artwork revision (bottom-row tiles 57/58 and 61/62
 * are no longer pixel-identical; rebuilt from the updated completed-puzzle image). */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[48]="d85,c4d,a3c,73b,28b,29c,4de*2,4df*4,3de*2,2ce*2,16a,059,28b,2ad,17a,059,047,036,047,059,047,025,226,82b*2,83b,2bd,28b,15a,93c,a3c,d6e,d7e,e7f*4,e7e,d7e,d6e,e5f,b4d,81a,92b,c4d,b4d,81a,71a,518*2,71a,81a,517,416,249,25a,159,984";
window.REF_ROWS[49]="e94,c4d,a3c,73b,28b,17b,059,169,4df*4,159,059,2bd,2ce,16a,059,28b,2ad,17a,059,047,036,047,059*3,048,137,237,83b,2bd,27b,15a,93c,a3c,81a*2,d6e,e7f*3,a4c,81a,a3c,e5f,b4d,81a,92b,c4d,b4d,81a,71a,518*2,71a,81a*3,618,528,249,884";
window.REF_ROWS[50]="d84,c4d,a3c,72b,28b*2,059,159,4df*4,159,059,2bd,2ce,16a,059,28b,2ad,17a,059,047,036,047,058*3,047,125,226,83b,2bd,27b,159,93c,a3c,81a,71a,d6e,e7f*3,a4c,71a,a3c,e5f,b4d,81a,92b,c4d,b4d,81a,71a,518*2,71a*4,517,316,247,884";
window.REF_ROWS[51]="d84,c4d,92c,72b,28b*2,036*2,2ce*4,147,036,29c,2ad,169,059,28b,2ad,17a,059,047,036*3,035,024,226,81b*2,72b,2ac,27b,159,93c,a3c,618,518,c4d,e5f*3,93b,518,82a,c4d,b3c,81a,92b,c4d*2,81a,71a,518*4,416,315,248,159*2,775";
window.REF_ROWS[52]="d85,b3d,92c,63b,28b,17b,036,146,2ce*4,147,036,28b,2ad,169,059,28c,2ad,16a,059,047,036*3,035,024,226,81b,92c,72b,2ac,17a,159,93c,a3c,618,518,b4d,e5f*3,93b,518,82a,c4d,b3c,81a,82b,c4d*2,81a*2,518*4,248,159*2,169*2,775";
window.REF_ROWS[53]="d75,b3d,92c,63b,28b,29c,3ce*2,4df*4,3ce*2,2ad*2,158,036,18a,2ad,158,036*3,035,025,327,71a*2,81b,a2c,72b,2ac,17a,158,93c,a3c,d6e,d7e,e7f*5,e7e,d6e,c4d,a3c,518,629,c4d*2,518*4,416*2,247,169,17a*2,169,675";
window.REF_ROWS[54]="d76,b3d,92b,63b,28b,29c,4df*8,2ad*2,158,036,17a,2ad,169,036*3,035,024,327,81b,92c*3,72b,2ac,17a,158,93c,a3c,d7e,e7f*7,d6e,c4d,a3c,518,618,c4d*2,518*4,416,315,247,169,17a*2,169,665";
window.REF_ROWS[55]="d76,b3d,82b,53a,28b,28c,29c*9,28c,147,025,169,28c,158,025*4,024,327,81b,92c*2,92b,72b,29c,169,148,93c,a3c,a4c*8,a3c*2,83b,416,517,a3c*2,416*4,415,315,237,169*4,565";
