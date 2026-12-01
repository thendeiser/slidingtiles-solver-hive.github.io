/* refgrid4.js - reference board grid rows 33-40 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter.
 * Updated for the Winterfest artwork revision (bottom-row tiles 57/58 and 61/62
 * are no longer pixel-identical; rebuilt from the updated completed-puzzle image). */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[32]="ea0,e7e,e6f*3,e6e*15,e5e*9,e7d,fd4,eb1,eb0,da1,3be*28,29e,da1";
window.REF_ROWS[33]="ea1,e7f,d4e*27,d5d,e79,c69,8c9,6a9,2ae*27,2be,29d,da2";
window.REF_ROWS[34]="ea1,e7f,d4e*29,b4e,3ce,2ae*29,29d,ca2";
window.REF_ROWS[35]="ea1,e6e,d4e*18,c3e*8,d4e*3,b4e,3ce,2ae*18,29e*8,2ae*3,28d,ca3";
window.REF_ROWS[36]="ea1,e6e,d4e*17,c3e,a6e,89e*5,97e,c3e,d4e*3,b3d,3ce,2ae*17,29d,49e,aae*6,28d,2ae*3,18d,ba3";
window.REF_ROWS[37]="ea1,e6e,d4e,c3e*4,d4e*2,c3e*4,c4e,d4e*3,c4e,c3e,c3d,88e,5ef*5,7be,c2d,c3e*2,c4e,b3d,3ce,2ad,29d*4,2ad*2,29d*5,2ad*3,29d*2,28d,68e,e9f*5,d9f,28d,29d*2,2ad,18d,b93";
window.REF_ROWS[38]="ea2,e6e,c4e,b2d,83c*2,b2d,c4e*2,b2d,83c*2,a2d,c4e*4,b3d,a4d,97e,8ae,6ef*2,7ef*3,8cf,97e,96e,b2d,c4e,b3d,3ce,29d,28d,45c*2,28c,2ad*2,28d,46c,45c,37c,29d,2ad*3,29d,48d,8ae,a9e,e9f*2,eaf*4,8ae*2,28d,29d,18c,a94";
window.REF_ROWS[39]="ea2,d6e,c4d,a2c,148*2,b2d,c3d*2,b2d,248,148,92c,c3d*4,b3d,88e,5ef,7ef,9ff,bff,dff*3,bff,5ef,6be,b2d,c4d,a3d,3ce,29d,27c,61a*2,27c,29d*2,28c,52a,61a,35b,28c,29d*3,28c,68d,e9f,eaf,fbf*2,fdf*4,e9f*2,28c,29d,18c,b93";
