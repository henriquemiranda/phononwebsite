import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import { PhononHighcharts } from '../src/phononhighcharts.js';
import { PhononWebpage } from '../src/phononwebpage.js';

function createPhonon() {
  return {
    distances: [0, 0.5, 1],
    eigenvalues: [[0, 10], [5, 12], [8, 14]],
    line_breaks: [[0, 3]],
    highsym_qpts: { 0: 'G', 1: 'M' },
    kpoints: [[0, 0, 0], [0.25, 0, 0], [0.5, 0, 0]],
  };
}

// Like Highcharts, a point cannot be selected anymore once its chart is destroyed.
function createFakeChart(options) {
  const chart = {
    destroyed: false,
    destroy() { this.destroyed = true; },
    redraw() {},
  };
  chart.series = options.series.map((seriesOptions) => ({
    name: seriesOptions.name,
    options: seriesOptions,
    points: (seriesOptions.data || []).map((data) => ({
      x: data.x,
      options: data,
      selected: false,
      select(value) {
        if (chart.destroyed) { throw new TypeError('point of a destroyed chart'); }
        this.selected = value;
      },
    })),
  }));
  return chart;
}

function getSelectedModes(chartHelper) {
  return chartHelper.chart.series.flatMap((series) => series.points
    .filter((point) => point.selected)
    .map((point) => [point.options.kIndex, series.options.bandIndex]));
}

describe('PhononHighcharts selection sync', () => {
  it('selects points using bandIndex metadata instead of series name', () => {
    const chartHelper = new PhononHighcharts(null);
    let deselected = false;
    let selected = false;
    const previousPoint = {
      select(value) {
        if (value === false) {
          deselected = true;
        }
      },
    };
    const targetPoint = {
      x: 1.25,
      select(value) {
        if (value === true) {
          selected = true;
        }
      },
    };

    chartHelper.selectedPoint = previousPoint;
    chartHelper.selectedBandIndex = 0;
    chartHelper.selectedX = 0.0;
    chartHelper.chart = {
      series: [
        {
          name: 'custom-label',
          options: {
            bandIndex: 4,
          },
          points: [targetPoint],
        },
      ],
    };

    chartHelper.selectModePoint({ distances: [1.25] }, 0, 4);

    assert.equal(deselected, true);
    assert.equal(selected, true);
    assert.equal(chartHelper.selectedPoint, targetPoint);
    assert.equal(chartHelper.selectedBandIndex, 4);
    assert.equal(chartHelper.selectedX, 1.25);
  });

  it('prefers the exact k-index when multiple points share the same x position', () => {
    const chartHelper = new PhononHighcharts(null);
    let selectedPoint = null;
    const firstPoint = {
      x: 2.0,
      options: { kIndex: 5 },
      select(value) {
        if (value === true) {
          selectedPoint = 'first';
        }
      },
    };
    const secondPoint = {
      x: 2.0,
      options: { kIndex: 6 },
      select(value) {
        if (value === true) {
          selectedPoint = 'second';
        }
      },
    };

    chartHelper.chart = {
      series: [
        {
          name: '4',
          options: { bandIndex: 4 },
          points: [firstPoint, secondPoint],
        },
      ],
    };

    chartHelper.selectModePoint({ distances: [0, 0, 0, 0, 0, 2.0, 2.0] }, 6, 4);

    assert.equal(selectedPoint, 'second');
    assert.equal(chartHelper.selectedK, 6);
  });

  describe('after the chart is rebuilt', () => {
    let previousHighcharts;
    beforeEach(() => {
      previousHighcharts = globalThis.Highcharts;
      globalThis.Highcharts = { chart: (container, options) => createFakeChart(options) };
    });
    afterEach(() => {
      globalThis.Highcharts = previousHighcharts;
    });

    it('marks the same mode again', () => {
      const chartHelper = new PhononHighcharts([null]);
      const phonon = createPhonon();
      chartHelper.update(phonon);
      chartHelper.selectModePoint(phonon, 1, 1);
      assert.deepEqual(getSelectedModes(chartHelper), [[1, 1]]);

      chartHelper.update(phonon);
      chartHelper.selectModePoint(phonon, 1, 1);
      assert.deepEqual(getSelectedModes(chartHelper), [[1, 1]]);
    });

    it('marks a different mode without touching the destroyed point', () => {
      const chartHelper = new PhononHighcharts([null]);
      const phonon = createPhonon();
      chartHelper.update(phonon);
      chartHelper.selectModePoint(phonon, 1, 1);

      chartHelper.update(phonon);
      chartHelper.selectModePoint(phonon, 2, 0);
      assert.deepEqual(getSelectedModes(chartHelper), [[2, 0]]);
    });

    it('keeps the mode marked when the atom weights are switched on and off', () => {
      const chartHelper = new PhononHighcharts([null]);
      const page = Object.create(PhononWebpage.prototype);
      Object.assign(page, {
        phonon: createPhonon(), dispersion: chartHelper, k: 2, n: 1, showModeWeightsOnPlot: false,
      });
      chartHelper.reflow = () => {};
      chartHelper.update(page.phonon, page.getDispersionOptions());
      chartHelper.selectModePoint(page.phonon, page.k, page.n);

      for (const enabled of [true, false]) {
        const previousChart = chartHelper.chart;
        page.showModeWeightsOnPlot = enabled;
        page.refreshDispersionAppearance();
        assert.notEqual(chartHelper.chart, previousChart, 'the chart should be rebuilt');
        assert.deepEqual(getSelectedModes(chartHelper), [[2, 1]]);
      }
    });
  });
});
