// 部署後把 Apps Script Web App 網址貼在這裡（結尾是 /exec）。
// 留空 = 示範模式（假資料、不連線，可先給員工試操作；示範通行碼 1234）。
window.STOCKTAKE_CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbyM6Y2CD1vbM1Bm5ndbGSLiuT0zMmT4AZYXZfljq-Gzj1BNN02JAnA13W1xqpZ_5e6Y/exec',
  // 輸入的數量大於等於這個值時，多問一次「對嗎？」，防止多按一個 0
  LARGE_QTY_CONFIRM: 500,
  // 最多可輸入幾位數
  MAX_DIGITS: 5
};
