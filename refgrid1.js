/* refgrid1.js - reference board grid rows 9-16 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter.
 * Updated for the Winterfest artwork revision (bottom-row tiles 57/58 and 61/62
 * are no longer pixel-identical; rebuilt from the updated completed-puzzle image). */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[8]="eb1,e83,e65,d33,942,662,a42,d43,d54,d43,942,662,942,d33,d54*3,d43,d65,dc9,cd9,cfa*2,dfc*3,deb,dca,da8,d32,d43,c43,9d8,6c5,5a3,932*2,4b3,6c6,6c5,4b3,922*2,4b3,6c5*4,4c4,cc9,fca,fcb*2,fdc,fed*3,fcb,fba,9b7,5c4,5c5,9b2,eb1";
window.REF_ROWS[9]="eb1,e83,e65,d33,642,262,842,c32,d33,c32,742,262,742,c32,d33*3,c32,c75,be9,ce9,cfa,dfb,efc*3,dfc,be9,bb7,d32,d43,c43,9d8,6c5,493,611*2,4b3*4,611*2,4a3,4b3*5,c96,f97,fba,fcb,fdd,fed*3,fba,f97,aa5,5b4*2,8a2,eb1";
window.REF_ROWS[10]="eb1,e83,d54,d33,642,152,472,783*3,473,152,472,794*3,9a6,cb9,dda,dfb*2,cfa,dfb,efc*3,dfb,ae8,bb7,c32,d44,c43,9d7,6c5,493,611*2,c54*4,611*2,b44,c54*3,eb9,fca,fdc,fed,fdc,fcb,fdd,fed*3,fba,f97,aa5,5b4*2,8a2,eb1";
window.REF_ROWS[11]="eb1,e83,d54,c33,542,152,372,493*3,272,152,272,493*3,7b6,be9,cea,efc*2,cfa,dfb,efc*3,dfb,ae8,bb7,c32,d43,b43,9d7,6c5,493,611*2,a33*4,711*2,a33*4,e86,f97,fcb,fed,fdc,fcb,fdc,fed,fdd,fdc,eb9,d96,8a5,5b4*2,7a2,eb0";
window.REF_ROWS[12]="eb1,e83,d54,c32,652,372,262*2,594,6b5*3,484,262,494,7c6,8d7,ae8,be9,dfb,dfa,cfa,dfa,dfb,cfa,be9,bc8,b53,b43,c32,c43,b33,9d7,5b5,593,a33*2,611*2,e65*4,822,611,d54,e65,f87,f97,fba,fcb*5,fa9,f97,995,4a3*2,5b4*2,7a2,eb0";
window.REF_ROWS[13]="eb0,e74,d54,c33,752,383,262,152,5a5,8d7*3,594,152,594,8d7,9d8,ae8,be9,cfa*6,ae8,bb7,c32,c43*3,a33,8d7,5b5,493,a33*2,611*2,e65*4,712,611,d54,e65,f87,f97,fba,fcb*5,ea8,e86,995,4a4,6b5*2,5b4,6a2,eb0";
window.REF_ROWS[14]="eb0,e74,d54,b33,662,383,6a5,8b7,9d7,ae8*3,9d7,8c7,8d7*2,9d8,ae8,be8,be9*5,8b7,252,442,b32,c44,c43*2,a33,8d7,5b5,493,a33*2,e87*2,f97*6,e65*2,f87,f97*7,944,511,442,4a4,5b4,5b5,4a4,692,eb0";
window.REF_ROWS[15]="eb0,d73,c54,b32,662,383,8c6,ae8*7,9d8,8d7,9d7,ae8*7,8b6,141,331,a22,b22,b32,c43,a33,8c7,5a4,483,a33,b43,f97*8,e65*2,f86,f97*6,e97,944,511,442,393*2,493,4a4,792,eb0";
