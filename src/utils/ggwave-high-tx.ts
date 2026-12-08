// INVISIBLE_MAIN_V1: Experimental lab DSP (48kHz / 19kHz SSB / 1.5x)

      // HIGHFREQ_HIDDEN_TRANSMIT: analytic-signal single-sideband 19 kHz shift.
      // Restore on RX by -19000 Hz shift and 2/3 resampling (ghFeed).
      function highFFT(re: Float64Array, im: Float64Array, inverse: boolean): void {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
          let bit = n >> 1;
          while (j & bit) { j ^= bit; bit >>= 1; }
          j ^= bit;
          if (i < j) {
            const tr = re[i]; re[i] = re[j]; re[j] = tr;
            const ti = im[i]; im[i] = im[j]; im[j] = ti;
          }
        }
        for (let len = 2; len <= n; len *= 2) {
          const ang = (inverse ? 2 : -2) * Math.PI / len;
          const wrStep = Math.cos(ang), wiStep = Math.sin(ang);
          for (let i = 0; i < n; i += len) {
            let wr = 1, wi = 0;
            for (let j = 0; j < len / 2; j++) {
              const a = i + j, b = a + len / 2;
              const ur = re[a], ui = im[a];
              const vr = re[b] * wr - im[b] * wi;
              const vi = re[b] * wi + im[b] * wr;
              re[a] = ur + vr; im[a] = ui + vi;
              re[b] = ur - vr; im[b] = ui - vi;
              const nextR = wr * wrStep - wi * wiStep;
              wi = wr * wiStep + wi * wrStep;
              wr = nextR;
            }
          }
        }
        if (inverse) {
          for (let i = 0; i < n; i++) {
            re[i] /= n;
            im[i] /= n;
          }
        }
      }

      export function createHighFrequencyWaveform(samples: Float32Array): Float32Array {
        const fs = 48000, stretch = 1.5, shift = 19000, pad = 8192;
        let n = 1;
        while (n < samples.length + 2 * pad) n *= 2;
        if (n > 1048576) throw new Error('High-frequency payload too long');
        const re = new Float64Array(n), im = new Float64Array(n);
        re.set(samples, pad);
        highFFT(re, im, false);

        // Keep only original GGWave's 1.5–6.6 kHz band, making an analytic
        // signal before shifting to ~20.0–23.4 kHz. 70 Hz soft edges.
        for (let k = 0; k < n; k++) {
          const f = k * fs / n;
          let weight = 0;
          if (k > 0 && k < n / 2) {
            if (f >= 1570 && f <= 6530) weight = 1;
            else if (f > 1500 && f < 1570)
              weight = .5 - .5 * Math.cos(Math.PI * (f - 1500) / 70);
            else if (f > 6530 && f < 6600)
              weight = .5 + .5 * Math.cos(Math.PI * (f - 6530) / 70);
          }
          re[k] *= 2 * weight;
          im[k] *= 2 * weight;
        }
        highFFT(re, im, true);

        // 1.5x time stretch with windowed-sinc interpolation, then SSB shift.
        const out = new Float32Array(Math.ceil(samples.length * stretch));
        const half = 16;
        let peak = 0;
        for (let i = 0; i < out.length; i++) {
          const x = pad + i / stretch;
          const base = Math.floor(x);
          let real = 0, quadrature = 0, norm = 0;
          for (let j = base - half + 1; j <= base + half; j++) {
            const d = x - j;
            const sinc = Math.abs(d) < 1e-9 ? 1 : Math.sin(Math.PI * d) / (Math.PI * d);
            const window = .5 + .5 * Math.cos(Math.PI * d / half);
            const w = sinc * window;
            real += re[j] * w;
            quadrature += im[j] * w;
            norm += w;
          }
          const phase = 2 * Math.PI * shift * i / fs;
          const value = (real * Math.cos(phase) - quadrature * Math.sin(phase)) / norm;
          if (!Number.isFinite(value)) throw new Error('High-frequency DSP produced invalid samples');
          out[i] = value;
          peak = Math.max(peak, Math.abs(value));
        }
        if (peak < 1e-7) throw new Error('High-frequency signal is empty');
        // Do not boost output; only attenuate to keep headroom.
        if (peak > 0.5) {
          const gain = 0.5 / peak;
          for (let i = 0; i < out.length; i++) out[i] *= gain;
        }
        return out;
      }
