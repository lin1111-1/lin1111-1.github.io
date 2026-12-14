"""Offline checks for matched Chinese economic releases and phase changes."""
from datetime import datetime
import unittest
from unittest.mock import patch

import economic_cycle as clock


def sample(pmi, cpi):
    def rows(values):
        return {f"2025-{i:02d}": {"value": v, "source": "eastmoney"}
                for i, v in enumerate(values, 1)}
    return {"pmi": rows(pmi), "cpi": rows(cpi)}


class ClockTest(unittest.TestCase):
    now = datetime(2025, 5, 8, tzinfo=clock.CN)

    def test_phases_and_thresholds(self):
        for pmi, cpi, phase in [
            ([52, 50, 49.9], 0, "recession"),
            ([49, 50, 50], 0, "early"),
            ([50, 51, 50], -0.1, "late"),
            ([49, 48, 51], 0.1, "overheat"),
            ([49, 48, 49], 0.1, "stagflation"),
        ]:
            with self.subTest(phase=phase):
                self.assertEqual(clock.classify(**sample(pmi, [0, 0, cpi])), ("2025-03", phase))

    def test_no_lookahead_then_new_release(self):
        old = sample([50, 48, 49], [1, 0.8, 0.6])
        partial = clock.combine(self.now, old, {}, sample([50, 48, 49, 51], [1, 0.8, 0.6]))
        self.assertEqual((partial["month"], partial["phase"]), ("2025-03", "recession"))
        fresh = clock.combine(self.now, partial, {}, sample([50, 48, 49, 51], [1, 0.8, 0.6, 0.4]))
        self.assertEqual((fresh["month"], fresh["phase"]), ("2025-04", "early"))
        self.assertTrue(fresh["confirmed"])
        stale = clock.combine(self.now, fresh, {}, old)
        self.assertEqual(stale["month"], "2025-04")
        self.assertFalse(stale["confirmed"])
        self.assertEqual(clock.prior("2025-01"), "2024-12")

    def test_missing_previous_month(self):
        data = sample([50, 50, 50, 50], [1, 1, 1, 1])
        del data["pmi"]["2025-02"]
        with self.assertRaises(ValueError):
            clock.classify(**data)

    def test_nbs_priority_and_negative_cpi(self):
        url = clock.NBS + "202504/t20250409_1234567.html"
        cpi, _ = clock.releases("""<a href="./202504/t20250409_1234567.html"
             title="2025年3月份居民消费价格同比下降0.2%"></a>
             <a href="./202503/t20250309_1111111.html" title="2025年2月份居民消费价格同比持平"></a>""")
        result = clock.combine(self.now, {}, {"cpi": cpi}, sample([51, 51, 50], [0, 0, 1]))
        self.assertEqual(result["phase"], "late")
        self.assertEqual(result["cpi"]["2025-03"], {"value": -0.2, "source": url})

    def test_nbs_manufacturing_only(self):
        with patch.object(clock, "get", return_value="""2025年3月中国采购经理指数运行情况
            非制造业采购经理指数（PMI）为51.5% 制造业采购经理指数（<b>PMI</b>）为49.8%
            <tr><td>2025年2月</td><td>49.2</td></tr>"""):
            series = clock.nbs_pmi("2025-03", "test")["pmi"]
            self.assertEqual(series["2025-03"]["value"], 49.8)
            self.assertEqual(series["2025-02"]["value"], 49.2)


if __name__ == "__main__":
    unittest.main()
