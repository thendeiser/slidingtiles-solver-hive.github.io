/* refgrid3.js - reference board grid rows 25-32 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter.
 * Updated for the Winterfest artwork revision (bottom-row tiles 57/58 and 61/62
 * are no longer pixel-identical; rebuilt from the updated completed-puzzle image). */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[24]="ea0,d54,a33,822,473,383,5a4,5a5*2,5a4*5,494,493,262,141,262,493,372,141*5,331,822,a33*3,732,5b5,383,362,a33*2,b44*3,b43*5,a33*2,722,511,822,a33,822,511*5,421,272,384*2,383,372,ea0";
window.REF_ROWS[25]="ea0,d54,a33,822,473,383*11,252,141,262,383,262,141*5,331,822,a33*2,933,732,5b5,383,352,a33*12,612,511,822,a33,822,511*5,421,262,384*2,383,362,ea0";
window.REF_ROWS[26]="ea0,c54,a33,722,542*12,532,521,532,642,532,521*5,621,822,a33,933*2,732,5b5,383,252,452*10,352,252*12,262,384,383*2,262,ea0";
window.REF_ROWS[27]="ea0,c44,933,822*24,922,933*2,923,732,4b5,383,373*19,383*9,262,ea0";
window.REF_ROWS[28]="ea0,c44,933*28,923,722,4b5,383*29,162,da0";
window.REF_ROWS[29]="ea0,c44,933,923*26,a44,dcc,dcb,ce8,bb1,373*28,152,da0";
window.REF_ROWS[30]="ea0,b43,822*7,722*17,712*3,843,fea,fd4,fd3,da1,262*4,252*20,152*5,c91";
window.REF_ROWS[31]="ea0,b58,a48*10,b48*2,b49*12,b59*3,c69,fe9,fd1,fc1,da1,3aa*11,3ab*6,3bb,3bc,3cd*9,2ad,da1";
