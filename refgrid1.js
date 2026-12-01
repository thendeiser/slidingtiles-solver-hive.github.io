/* refgrid1.js - reference board grid rows 9-16 of 64.
 * Run-length encoded comma-separated 12-bit RGB groups: "abc*N" means N repeats of group abc.
 * Rows are written at explicit indices, so load order does not matter. */
window.REF_ROWS=window.REF_ROWS||[];
window.REF_ROWS[8]="ea0,e84,e54,d33,852,562,a42,d43,d54,d43,752,372,752,d43,e54*3,d43,d76,ddb,deb,cfa,dfa,efc*4,ddb,dca,d32,e54,d32,ae8,7d6,5b4,932*2,693,6c5,7c6,5c4,853,932,683,6c5,7c6*3,6c5,8b6,fca,fcb*2,fdc,fed*4,fca,eba,5b4,7c6,5b4,ea0";
window.REF_ROWS[9]="ea0,e84,e54,d33,452,262,942,d32,d33,d32,742,262,642,d32,d33*3,d32,c75,be8,be9,cfa,dfa,efc*4,be8,bd8,d32,d54,d32,ad8,7c6,5b4,622,711,593,4b4*2,4b3,642,711,573,4b3,4b4*3,4b3,8a5,f97,fa9,fcb,fdc,fed*3,fdc,f97,e97,4b3,6c5,4b4,ea0";
window.REF_ROWS[10]="ea0,e84,d54,d33,442,152,483,6a4*3,473,152,373,6a4*3,8b6,dca,ddb,dfc,dfb,cfa,dfa,efc*4,ae8,bd8,c32,d44,c32,9d8,7c6,4b4,622,611,b44,c55*2,c54,822,611,a33,c54*3,d87,fca,fdb,fed,fdc,fcb,fdc,fed*3,fdd,f97,e97,4b3,6c5,4b3,ea0";
window.REF_ROWS[11]="ea0,e84,d54,c33,442,152,373,393*3,272,152,272,393*3,6a5,be9,cea,efc*2,cfa,dfa,efc*4,ae8,bd8,c32,d44,c32,9d8,7c6,4b4,622,611,a33,b33*2,a33,822,611,922,a33*3,c65,f97,fb9,fed,fdc,fcb,fdc,fed*4,e97,d97,4a3,6c5,4a3,ea0";
window.REF_ROWS[12]="ea0,e84,d54,c32,562,373,262*2,494,7c6*3,594,252,494,8d6,9d7,ae8,be9,dfa*2,cfa*2,dfa,cfa,be9,bd8,b43*2,c22,d44,c32,9d8,6c6,4a3,943,a33,722,712,b43,e54,d54*2,a33,712,a33,e54,e76,f97,fa9,fcb*5,fca,f97,e97,4a3*3,6b5,4a3,ea0";
window.REF_ROWS[13]="ea0,e74,d54,c32,573,383,262,152,5a5,8d7*3,5a5,152,594,8d7,9d7,ae8,be9,cfa*6,ae8,ad8,b22,c43*2,c44,b22,9d8,6c5,4a3,a43,a33,722,611,c44,e65*3,a33,611,a33,e65,e76,f97,fa8,fcb*5,fca,f97,e97,4a3,6b5*3,4a3,ea0";
window.REF_ROWS[14]="ea0,e74,d54,b32,573,383,7a5,8c7,9d8,ae8*3,9d7,8c7*2,8d7,9d7,ae8,be8,be9*5,9c8,363*2,b22,c44*3,b22,8d7,6b5,4a3,943,a33,d76,e87,f87,f97*3,e87*2,e76,e65,e76,f97*7,d86,612,522,4a3,6b5*3,4a3,ea0";
window.REF_ROWS[15]="ea0,d75,c54,b32,573,383,8c6,ae8*7,9d8,8d7,9d7,ae8*7,9c7,141*2,b22,b32*2,c43,b22,8d7,6b5,493,943,a33,e76,f97*7,f76,e65,e76,f97*7,d76,511*2,393*3,5b5,393,ea0";
