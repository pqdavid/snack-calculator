const express = require('express');
const cors = require('cors');
const puppeteer = require('puppeteer');

const app = express();
app.use(cors());
app.use(express.static('public'));

const YALLVEND_URL = 'https://pay.yallvend.com/app/point_check/point_check?key=54897e8885489ca705c9dc4cd36abeffd22bfa86b69e7fd80ee902576d9b9ea5&country=tw';

async function fetchCreditByEmployeeId(employeeId) {
	if (!employeeId) throw new Error('員工編號不可為空');

	const browser = await puppeteer.launch({
		headless: 'new',
		args: ['--no-sandbox', '--disable-setuid-sandbox']
	});
	const page = await browser.newPage();

	try {
		await page.goto(YALLVEND_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

		// 嘗試找到輸入框（以第一個可輸入的 input 為準）
		const inputHandle = await page.waitForSelector('input, input[type="text"], input[type="number"]', { timeout: 20000 });
		await inputHandle.click({ clickCount: 3 });
		await inputHandle.type(String(employeeId), { delay: 30 });

		// 直接按 Enter 送出查詢（避免使用 XPath 以提高相容性）
		await page.keyboard.press('Enter');

		// 等待結果區塊渲染（等到頁面文字出現 Credit 與數字）
		await page.waitForFunction(() => {
			const text = document.body.innerText || '';
			if (!/credit/i.test(text)) return false;
			return /-?\d+(?:\.\d+)?/.test(text);
		}, { timeout: 20000 });

		const credit = await page.evaluate(() => {
			function extractNumberFromText(text) {
				if (!text) return null;
				const m = text.replace(/[ ,]/g, '').match(/(-?\d+(\.\d+)?)/);
				return m ? Number(m[1]) : null;
			}

			// 1) 找包含 "Credit" 的元素
			const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, null);
			let best = null;

			while (walker.nextNode()) {
				const el = walker.currentNode;
				if (!el) continue;
				const text = el.textContent?.trim() || '';
				if (text.toLowerCase().includes('credit')) {
					let val = extractNumberFromText(text);
					if (typeof val === 'number' && !Number.isNaN(val)) { best = val; break; }
					const sibling = el.nextElementSibling;
					if (sibling) {
						val = extractNumberFromText(sibling.textContent || '');
						if (typeof val === 'number' && !Number.isNaN(val)) { best = val; break; }
					}
					const parent = el.parentElement;
					if (parent) {
						val = extractNumberFromText(parent.textContent || '');
						if (typeof val === 'number' && !Number.isNaN(val)) { best = val; break; }
					}
				}
			}

			// 2) 若沒抓到，試表格格式
			if (best == null) {
				const rows = document.querySelectorAll('table tr');
				for (const row of rows) {
					const cells = row.querySelectorAll('td, th');
					if (cells.length >= 2) {
						const left = cells[0].textContent?.trim().toLowerCase() || '';
						if (left.includes('credit')) {
							const right = cells[1].textContent || '';
							const val = extractNumberFromText(right);
							if (typeof val === 'number' && !Number.isNaN(val)) { best = val; break; }
						}
					}
				}
			}

			return best;
		});

		if (credit == null || Number.isNaN(credit)) {
			throw new Error('未能從頁面解析到 Credit（可能版面或權限變更）');
		}

		return credit;
	} finally {
		await browser.close();
	}
}

app.get('/api/credit', async (req, res) => {
	try {
		const emp = String(req.query.emp || '').trim();
		if (!emp) return res.status(400).json({ error: '缺少參數 emp（員工編號）' });

		const credit = await fetchCreditByEmployeeId(emp);
		res.json({ credit });
	} catch (err) {
		res.status(500).json({ error: err.message || '查詢失敗' });
	}
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
	console.log(`Server started: http://localhost:${PORT}`);
});
