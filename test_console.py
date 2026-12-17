"""Run from the extracted archive with AFM_KIT set to the public kit."""

import sys, os, unittest, io
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path[:0] = [
    str(ROOT),
    str(ROOT / "code"),
    str(Path(os.environ["AFM_KIT"]).resolve() / "code"),
]
import numpy as np
from afm_console.session import Session, Settings, discrepancy
from evaluation.harness import run_scan
from fortiches import Detector
from simulator.twin import simulate_scan


class TestScan(unittest.TestCase):
    def make(self, auto=True, tol=2, fault="abrupt_fracture", seed=42):
        return Session(Settings("beads", fault, 1, seed, auto, tol))

    def run_until(self, s):
        while s.state in ("running", "diagnostic"):
            before = s.n
            msg = s.step("next")
            self.assertEqual(len(msg["scores"]), s.n - before)
            if s.state != "complete":
                self.assertNotIn("onset", msg)
                self.assertNotIn("simulated", msg)

    def test_suspend_resume(self):
        s = self.make()
        self.run_until(s)
        self.assertEqual(s.state, "paused")
        self.assertEqual(s.n, s.alert + 1)
        self.assertGreater(s.rms, 2)
        partial = np.load(io.BytesIO(s.export()))
        self.assertEqual(partial["height_nm"].shape, (s.n, 1024))
        self.assertNotIn("surface", partial)
        self.assertNotIn("simulated_onset", partial)
        with self.assertRaises(ValueError):
            s.step("next")
        s.step("resume")
        self.run_until(s)
        self.assertEqual(s.state, "complete")
        scan = simulate_scan(
            s.twin.surface, s.twin.schedule, 1, seed=42, confounders=s.twin.noise
        )
        ref = run_scan(
            Detector,
            scan["height_trace"],
            scan["height_retrace"],
            dict(pixel_size_nm=1),
        )
        np.testing.assert_array_equal(s.p, ref["p_deg"])
        np.testing.assert_array_equal(s.classes, ref["class_probs"])
        out = np.load(io.BytesIO(s.export()))
        for key in ("surface", "tip_radius_per_line"):
            np.testing.assert_array_equal(out[key], ref["outputs"][key])
        self.assertEqual(len([v for v in s.log if "Requested" in v["message"]]), 1)
        print(
            "alert",
            s.alert,
            "onset",
            s.twin.meta["onset_line"],
            "RMS",
            s.rms,
            s.report(s.n)["condition"],
        )

    def test_continue(self):
        s = self.make(tol=100)
        self.run_until(s)
        self.assertEqual(s.state, "complete")
        self.assertIsNotNone(s.diagnostic)

    def test_manual(self):
        s = self.make(auto=False)
        s.step("next")
        s.step("pause")
        s.step("resume")
        while s.alert is None and s.state == "running":
            s.step("next")
        self.assertIsNotNone(s.alert)
        self.assertIsNone(s.diagnostic)
        s.step("stop")
        self.assertEqual(s.state, "stopped")
        with self.assertRaises(ValueError):
            s.step("resume")

    def test_false_alarm(self):
        s = self.make(fault="clean")
        self.run_until(s)
        self.assertEqual(s.state, "paused")
        self.assertEqual(s.alert, 952)
        s.step("resume")
        self.run_until(s)
        result = s.report(s.n)
        self.assertEqual(result["simulated"], "Clean")
        self.assertEqual(result["onset"], -1)
        self.assertEqual(result["condition"], "Double tip")

    def test_clean(self):
        s = self.make(fault="clean", seed=100)
        self.run_until(s)
        self.assertEqual(s.state, "complete")
        self.assertIsNone(s.alert)
        self.assertEqual(s.report(s.n)["condition"], "Clean")

    def test_boundary(self):
        for v in (0, -1, float("nan"), 101):
            with self.assertRaises(ValueError):
                self.make(tol=v)
        a = np.full((1024, 1024), 4.0)
        a[32:] = 90
        self.assertEqual(discrepancy(np.ones((32, 1024)), a), 0)


if __name__ == "__main__":
    unittest.main()
