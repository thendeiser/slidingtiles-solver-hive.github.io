/* refgrid0.js - reference board grid rows 1-8 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter.
 * Updated for the Winterfest artwork revision (bottom-row tiles 57/58 and 61/62
 * are no longer pixel-identical; rebuilt from the updated completed-puzzle image). */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[0]="fd3,ed6*3,ed7,ed8*3,ec8*2,ec7*6,ec6,ec4*2,ec5,ec6*3,ec5,ec4*4,ec3,eb3,eb2*6,eb1*3,ea1*9,ea0*9,ea1,eb1,db2*3,da1,eb1";
window.REF_ROWS[1]="eb1,ea2,e93,e94*14,f94*5,f95*2,f85*7,e74,cd8*3,ce8*9,ce9*2,be9*15,9e7,bb2,ec1";
window.REF_ROWS[2]="eb1,e93,f76,f75*5,f65*22,f54,e53,be9,8e7*5,8e6*23,6d5,ab2,ec1";
window.REF_ROWS[3]="eb1,e93,f75,f54*7,e54*21,e53,ae9,7d6*28,6d5,ab2,eb1";
window.REF_ROWS[4]="ec1,e93,e75,e54*27,e44,d43,ae9,7d6*28,6d5,ab2,eb1";
window.REF_ROWS[5]="eb1,e93,e65,e54*16,e43,e33*5,e32*2,e33,e54*2,e44,d43,ae8,7d6*17,5c4*8,6d5,7d6*2,6c5,9b2,eb1";
window.REF_ROWS[6]="eb1,e83,e65,e54*16,e43,d54,dca*5,da8,e32,e54*2,e44,d43,ae8,7d6*17,5c4,dc9,fba*5,9c6,5c5,6c5,7d6,6c5,9b2,eb1";
window.REF_ROWS[7]="eb1,e83,e65,e43,d33*3,d43,e54,d43,d33*3,d43,e54*3,d43,d33,d32,c64,be9*5,bb8,d22,d32,d33,e43,d43,ad8,6c5,4c4*2,4b4,4b3,7c6*2,4b3*4,6c5,7c6*3,5c4,4b3,4b4,d96,f97*5,8b5,5b4,4b4,5c5,6c4,9b2,eb1";
