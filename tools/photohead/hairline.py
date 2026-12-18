"""Step 5: the raw hairline (elevation per azimuth round the head) from the hair masks -> line_raw.npy. NaN where no frame saw it."""
import numpy as np, json, sys
import geom, fit
from scipy.ndimage import gaussian_filter1d, gaussian_filter
S=np.load('S.npy')
views=fit.load_views(step=1)
th=2*np.pi*np.arange(64)/64  # 64 azimuths (finer than the shell's columns; hairfit.py resamples)
line=fit.fit_hairline(S, views, th)
a=np.degrees(np.abs((th+np.pi)%(2*np.pi)-np.pi))
print('raw hairline (az, el):', ' '.join('%d:%s'%(x, '-' if np.isnan(y) else '%.0f'%np.degrees(y)) for x,y in zip(np.degrees(th), line)))
np.save('line_raw.npy',line)
