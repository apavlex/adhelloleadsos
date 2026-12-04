/**
 * Parse a fetch Response as JSON without surfacing raw parser errors. Render's restart page,
 * a login redirect, or any HTML reply otherwise shows up in Safari as
 * "The string did not match the expected pattern."
 * Resolves to { ok, j } where j.error explains what happened when the body was not JSON.
 */
function readJsonReply(r) {
  return r.text().then(function (txt) {
    try {
      return { ok: r.ok, j: txt ? JSON.parse(txt) : {} };
    } catch (_) {
      var msg;
      if (r.status >= 502 && r.status <= 504) {
        msg = 'AdHello is restarting after an update. Wait a minute, then try again.';
      } else if (r.status === 401 || r.status === 403 || (r.redirected && /\/login/.test(r.url || ''))) {
        msg = 'Your session expired. Refresh the page and sign in again.';
      } else {
        msg = 'The server sent an unexpected reply (' + r.status + '). Refresh the page and try again.';
      }
      return { ok: false, j: { success: false, error: msg } };
    }
  });
}

(function () {
  var mobileMenu = document.getElementById('mobileMenu');
  var mobileMenuPanel = mobileMenu ? mobileMenu.querySelector('div.absolute.inset-y-0.left-0') : null;
  var mobileMenuBtn = document.getElementById('mobileMenuBtn');
  var closeMobileMenuBtn = document.getElementById('closeMobileMenu');

  function openMobileMenu() {
    if (!mobileMenu || !mobileMenuPanel) return;
    // Clear stuck leave-nav frost / progress so they cannot block the hamburger.
    try { if (typeof hideNavLoading === 'function') hideNavLoading(); } catch (_) {}
    try { if (typeof hideNavProgress === 'function') hideNavProgress(); } catch (_) {}
    document.dispatchEvent(new CustomEvent('adhello:nav-popover', { detail: { id: 'mobile-menu' } }));
    // Force a cheap paint path (no blur) in case a stale stylesheet still has backdrop-filter.
    mobileMenu.style.setProperty('backdrop-filter', 'none', 'important');
    mobileMenu.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
    mobileMenu.style.removeProperty('opacity');
    mobileMenu.style.removeProperty('transition');
    mobileMenuPanel.style.removeProperty('transform');
    mobileMenuPanel.style.removeProperty('transition');
    mobileMenu.classList.remove('hidden', 'pointer-events-none', 'opacity-0');
    mobileMenu.classList.add('opacity-100');
    mobileMenuPanel.classList.remove('-translate-x-full');
    document.body.classList.add('overflow-hidden');
  }

  function closeMobileMenu(opts) {
    if (!mobileMenu || !mobileMenuPanel) return;
    var instant = !!(opts && opts.instant);
    if (instant) {
      mobileMenu.style.setProperty('transition', 'none', 'important');
      mobileMenuPanel.style.setProperty('transition', 'none', 'important');
    }
    mobileMenu.classList.add('opacity-0');
    mobileMenu.classList.add('pointer-events-none');
    mobileMenu.classList.add('hidden');
    mobileMenuPanel.classList.add('-translate-x-full');
    document.body.classList.remove('overflow-hidden');
    if (instant) {
      // Restore transitions after this frame so the next open still animates.
      requestAnimationFrame(function () {
        mobileMenu.style.removeProperty('transition');
        mobileMenuPanel.style.removeProperty('transition');
      });
      return;
    }
    setTimeout(function () {
      if (mobileMenu.classList.contains('opacity-0')) mobileMenu.classList.add('hidden');
    }, 160);
  }

  // Real AdHello app icon inline (data URI). Same mark as Flooring chrome.
  // Must not hit the network — iOS aborts mid-nav image fetches and left an empty/
  // solid yellow square when we tried SVG fill-only or remote <img> src.
  var NAV_LOADING_ICON_SRC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAAACXBIWXMAAAAAAAAAAQCEeRdzAAAQAElEQVR4nO2dB1hUZ7rHib1mV40Vo2IhCipiI9I7SlEURSy712zMk012b242m2Tvk5uyMTe5Wb0xMa41ioogoCBNEEFRUGkWepMqvQ69z8x73+87M0w7Q5vC3A3neX7PjMOZAX7ve/7nO985R7S0Rpd/vWXSxLFaOgunzdi0epbudquFRi4WC62cLbRtERsXxLk/zIfCAknMRDgNB1PCfIIt/ttqq/G8DXo6ry6eN3PyZC2tV0Zaa//LqqWvzv2ju+7u68eN/5kW6JxQ93BPVVuSRzc3ZT/0puyToOe5gGfk0QMfxXjqAd197GV4IkDwvIuQ7C5LEkNn0h4RidLshg5CAgvxbpR2AW2P3aDunmtbcahzwf2z1iHfvK//F5s3Z+lPmqghxZg2ZZzWficd25iLdtea4t3r+OkHgJt6ALpQLMqH1sS90JLg3kczIV7IHhGPGZr62M3wSJbGh26yxAnZBRwhsdLspDQ8YOG+ax/1QmIYyGuNsa7Q+mgndCa4kceeJ9429z88oHtg/tzxE0dE/Nixr2i956HrmB3iEkek92KXtyV7QAsRTqX3J969H/F7WMU3UvEs8uNEyBe/qx/xO+WKZ9jBcG8HbgkimuN2QlfCLigItc/4D4/lB6dOHqc++SbrZi99fNXhJmQchG7s9D7pLOJb5ImX1/WsHT9I8XK6XiHxMZLiGbZD3V2GRnxfF24ViZdtoizXz9ZXufxP/6B/EKOljuS6hPhEFvFDiRs28QPEzbDEP2ARf3/o4gm1QqK3QzNGFCdmR/Pnb696RyX76okTxmj5HzM7CukHoV08an4FcdO/fJc+6u+5QMfjXRB4zOjk9CljlSd/wvgxWsEnLLxI5LT+iuNGuuvF5VOiXKAG6cCdddiPJoHTJo8dr7B80vlC+aNxI0e8mPyaKGdK+0NXuPWjSSgWQbFNwf+Y6TEJ+b/quJHf9ULxlDsM7XGuZEvwmTxxzPDkf/m+3kEyxJQbN4p2/b9A3MiTT6i+w2wJpz81PDJk+cY41GxN8uDQHe5o3Ay660XynaA6kqE1dgf/XVcdl0HLJwdZj7wcQsjB1WjcDF+8kLooJ3gZurVs5ZLpswdVgPf26jrxcbg5OroZWtzIyneEqtuEbdAc4wyB3xt5DiifzO1kBTkndD31GI0bBbqeEc/Ir4wgbIWmGCfeHtt5Jv0WYL/jEjte6n6F42ZIXT/icaM88dVi4qsE4inhDlAftQ0enDGNmjCun0Pluxet/Mj8zmjcDD9uGPEC+eFboQLlU27ZQ+PdbXxX8/lmrPLJfD7nkTunNWE0bhSNGyK+Ukw8oTzMDurvbIXAf2zwZi3Au+4r9tD4GR3dKBw3jHhGfrlAPqEizBbKwmwb9XSmzZMpgP8PW073Pt83GjdKipsKMfHlRHwowQY40Q7wgfuSgxLyJ+HhcsoNp8TO5L2jcaOMuLklLZ6RXxZiA3WRduDz93VXJAqgs3D6jNoHbtUk/0fjRjlxUy4lvjTEmlIZZg3JnqaZ06eMEZ1G26Q/S7cl3r2HxM9o3CgvbsTFlwYTrPA1KygOtGjWXTRVu68A2y0XGHU/299P12tg3EQ7Qe0dBwbyfARHN/LiRlz8S0KQJaU63AbsNs807CuAs/l8q66n+/5/xE20M5Xe8PAQNKV8BU3Pv4L6uENQE2mPsp00Km6kxb8MsoCSmxa0AFuNZlmKF8C268k+zY8b7PS6GDfoKA0Bfm87CBfyvONlCNTe24ViHTUmbsTlE/EM5lB1yxocjGba9RXARawAGhk3FBea8d21iSBv6apNEIh30pi4KQkSiS8OJJhBVZgVOGwWKwDZAjqfeGhe3IjtZGvu2ENz5o9y5QuX5ozjGCO2GhM30vKLA01xJGRJCmArWYBkD82KG4nRDRMnPY1ZAxagpzGTxkkNCteEuBGJN4OiAFNKRWh/BdCIuJEcVtbgTpeT/PGA8oVLQ+JfsbvtVXYwNZS4oQQI5N8gmEBFiAUWYAZLATQkbqTH9GSE01lxR6CXNwAAHeWRUBVuO/JxEyDqeiK+kGIM5SHmYC9RADMsQJKHhsSN1MFU1DY6zOT3NKFaPsIdAD6u2wi193+P0h1GPG6I+D75142RLVAebCZbgI6kvRoRN9IHUjW4Q23Lu8g0P7+bpHz/0HUAWnN/gUoc7qlzdMMWNyLxxlCA8gv8t0BZkCnYb2IrgIadmaLDybu7gNuaj0p7UW4H0onPu9ghXyPr4Lq9+J6qyO0o3WHk4kYgvlAgvsD/TUrZTRMswG+lCpC4d+TjRuooluxIm1KOoFDsaj4eePHamEdhIWQQWwffw3n2FVTgmHvk4sZYIJ6Rn+9HMIJS+QXQrKni6siteOD1kOluXosIvrAQ4rRJroPv6aqJoydBhNJHIm7ExVN8N0NpoDHYyRbAXaOmiqsjHaAh/k8ok4Nym/GxUQT5N79VCtl1+Pjemrh3MV6sRixu+uT7GsELlP/CdxO8DNwiXYB5tu0J7iMaN9JzN9URdtBe4k8GlVSkNEwRWgQ0s6+D720t8oWyYPMRixsCIx65tolSEvAm2G38TT8FGOkzU5HbcBi5H3idRSiyEfjcell4DSi+iUKes6/TCNyOIqi840bn4UcibsTl5xF8NkLJDSPpAsxnCnBf/s1q6jwzVR1hCy1ZZN4HO5tbi9SwUIvyGyj9roOfwUk7Snd86o8bMfHXNlL5eT4boFimAKa4BcTv0ZAzU46IC/Q0JqNc0slVcgFeHaXfdfAzujmJUIrdT6SrO27Exed6E9ZD8fXNkgVwEhRAE06EV2H2c578DcWSDq4Efm+FfKjkgdapoJ9VG/8hlASaqD1uCLli8glF/pvAduOrkgVoIwXQgMv8qiLsobMyDKVhrPSWy4VI7awMhw4EeNX4WplcgF8L7WXBWABTtceNuPicq4aUIv+NYLtBugCP94xA3EjLd4C6uLeB310okPdSDqUovRLqEj6kkOfkNfnrlwEPP7Miej9KNlFj3GwQiBfJz/FaB4V+G9gKsHvEr7upvGUDrfnnsWNRaE+xXIBbhvuIBBzbO+DQ0gGfx9PX+n0Pvwqack5B0XUj9cWNlPhsigEU+pICTGcvwIhddxOxFaqj3YDb+gxzuwSlFcoF+OXQlHEMSoMwUm6aQmPGUfpav+/Bz+xteUpulqBbgbriJsfLUCAeuWKArIUC3/WyBWh9tHsEr7txpBcsNaZ+jXGCkdGTj7xg6JYCZfLa03BsvxtHM5aIBVRE7qKvUdnS6wvgdeNn4mfXJX+GEbBJbXEjEm8AWSg/6zIW4Joh2K6XW4CRuMyPma3srruDnYoHXz15KE2aXArwiqGt0JN2vvBgioxuWgsv0q/xcB158LmF0FkTIRBvrJa4ERfPsAbyfdaxFcBtxC7zqwizgXoy79MjFJ0jRbYA5nl17NtYALO+8TwpQNX9t1ByNpIjeGQD39+TCxUxf4AC3ApUHTdZEvLXQOYlwmosgAHYyBTgodsIXeaHO9JQa2h/eRW7H2OiO0sCnhj83hfQWRXMDCWDLcXG9BZ0h9pRGYTr5AGvK1Mu0JsPLQWeKHijWuKGir/MiKd46sMLb1KAaWIFMBEVQO1XFYfZQvW9fcDteIrCiaR0FjIo/N5cqEv6GEoCjGUOpoquvwm1CR/RDud1pkuRJgI/h9v2BErCXLAIm1QaN5liXU/IQPmEF1fXgo2hVAFasADqvGdKeGaqLMQCmrOPoVyMjq5Uhk5ZSHF6OPegNNQB48dc9mAKd6olwbbQ3XCPKSTLZzCk4FaQA/Wp/w153utUHjfi4jMu6lHyrq5hKUDcLrVfVUymhysinFDsXZRGOvS5XKA3C4eb/wPFN7bInbshoxtO2rd03f4+i3yv7oYoKLhhhsI3qiBu1gjES8pPp6yCPK/V0gWYK1sANdzEUIZDyIYnn6AQEhNP++E5xkY8lONwk3a6nLmbQoyh0vDteCzxmJGNsSYPwCJUPvwTxomBSuNGXHz6BcJKyL2i308B1HZVsS3GjzV0VvhjAVJQSrJc+N2pOMw8x3R/YP9zN2R005J/hr6H154sF35XCrSV+tBOF4pXdtxIil8FaSg/7Zc3aAGsDadKFSB218Dz9Eq8zI8cQFXHHkLBSSiEkCgXPq5DhplFWICB5m7I6Kb87u/oe8h7ue0J7HSQryVCScRuFGwg0fXDGd2wxo2EeEY+IeeynmQBHLEAzbE71XjPlA2UBplDa/5J7ESMhPZ4ufA7k3Er8RN0vOkg5m5wVIO0l/tiDCWj5McYX+yQ783J+gHFrlFJ3IiLTyWcJ+hCzqVV/RRADVcVkymEikhX6G26y4hueyQXflcy1CZ9BIX+mwc9d5PnbQjV8R9g8ZJwf/BQPlicnsYoyA+wRtFrlRA37F0vFE85twKyL60E63VTWAqglpsYbOBloClwUr9AuRgxbXGscMljx2Porr+Fw0s7OnUw2LkbslMtCLCA7rpQLPAjlB0rF35nIlQnfgxZl/SUHjdM1zPiU1A8w3LI9nyDpQAPdionbga87sYSx/J20F0TAPz2hyj7gQRcMfid8cBJ/4buWIc6VUxGN/WpX9HP4LbelwsPf4aOSj/I8d5IZyqVHTcS8s8uR5ZB1kVd9gKo4yYGclaq9vEfUT52eGsMSpAHCmqOgtIIV4wfoyFPFediDBWFOkJv8x3B591jaJGF1xYLpdEHIRNlKjNuxLv++VnCMnh+Zhl+H12wWjdZrADGc22bHriq/iYGMnWAO9P2knPYeRgBLXdlaWUeeR2x0FJwErt/87CnisnopjnvJyw2blEt0QzNInoF8PDrzTggIPM0gzqYGkLcpJwVyD+zTMBSyLywgqUA911VEDeSVyCQ7q+IdkcRpCuJkCgp7giIwq68C5Uxv4cC303DnirOwdFNaZQHbmlYVLIlCOiVIQoHBLchP8gBJa9UWtyId/0zFP/sNEEHMn5ZDlYGMgXYwdL1yr2quBh3pE1Z32LHYSS0REpxG+Uw8LA4HeWXsetN+qJmOFPFdFSDz9tKPbHgKLk5QpImEby2e1D7/HNI/0V3EAdTg48b0vHi8p+eXoIFWCZdgDm2jTE7VHoTAxnHl4ZthZ66AEY4CmAnHPht0VCb+AHK3aDwVDEZ3VQ+fA8FY9w03ZILKXxXjT9k+xjR6YKhx80KmbiRFI+cWkJJP78UCzBJVIBttADbRV2vgnumyHRxXfKHKAKjpvmWXHgtEVgkfygKsqERo/BUMe5U8/xMUK4fLW5vUxgSKqJRBK81EsofHMax+jKlxc0zMfGEJ/9cDOnnWArAueeiwpsYyPSBBXSWX6CCufiLy4PfdhuHnl+i2PVKmyrOQJl1zz9DwbdRdLAkHBGkAVqLz6B8fWbaYMhxI9X1p3QkxDMsgrRzOmC5VroAd50HsZMd3lXFpPur7v8O5YehZPxFGyXpk9EUgo834WX4dniBcpV1ZirTUw8KguxRSHv6GQAABwFJREFUciB+fhA+3pShRwD5GQrDtmNXL1VK3DwVE//k5CJIPvk6pJ1dQgogulF725bZdg13nVR0EwMzTdz64ihTABQspFcKLn69Jf9/Uf5G5Z6ZwiElyfSm3O+xy7HInIA+eqTgNodCQ8YResDUN32gQNxQqHhGfvLPCyH1zGLJLcBxy2zLhmhSADslxI251Bz9FjyYcoHeBn+UTDowQC7c5mAojzlA53KUfWaKjG6Kb+/GDg9C0TeQ65I0CLkB3XXXINvXBFJQrqJxIxLPyE+iBViEBZho1VcAe6PX1tdFbVPJTQzkQKoh5W/Y/WTTvy4XblMgdJSdxdzfwghX9pkp3AIy8WttJadosXuwIXoa/ETUi+A234TK+D/Ds1OLFYwbkXwiPukEQRtSTi/CnfBEo74C6C6epv0yxKaFbAFKvYkBu7/4phV0VV7AyCGi/RgaZOFhAWoS3qdHr6o6M5WKXVwe+zYtdk/9NbmQn4c0Q9rF1XQcP/y4EYj/mRHPsIA8dusvmbCirwDTp4wd9/SyeRa5u1yZNzGQqw6qHx3GXxjlN1yTD8cXuqsvQUGgJZ3DUc2ZKT3cqepCtvdm6Kq6SL9vT723iDpJejn+UBzpjl39ukJxIxSf+BNhASRjAR4en1e1cPa4GVrii8/Xhl7kP5RT5h3h5CCqreAodj/pcm928JfnNfkDJ+0/mTNTCl53M9DcDdm51j79K8aQH2a9lyS1oscezjVozD5CI6av44cRN4knGPFCnp1cAIFfzEucKP33Nf59j87Bhih75d0zhWP4Ihz7d1WeE4j26peSW06CAqjyzBRTgLwbVij6MkMtOz1YiPayU5B6QQ+FLx5W3IiLF5J6Whu+OzTzlJb0Qv4z0ZchVo2lYlebKXITAzmIKgwwxwKcBa5EAa7gJi+it9EHWl58R2XnCqWr+MwU2ak25nyNMXMVi3AJhctCfrb20pOQcn4l7fLhxA0b6We0YY/Z1N0yBSDLje8MvGvCrZV2zxQZSrbkfYMR5EvFS8sncBuvQfm9fZCNUlV1IlzyYEqXjm6Kwl2xAD6s8gnka/Xp/4Vd/rqE+KHEjTRkB/z4+ALOsvnj5rIWYLvZHLPaCGu+su6ZysM4KY3ciRF0lSIjv8kXWguP0rNRRLoqT4SLH0yRUQ0pRFPet7gFXmPpftwH1F2BHIyqZJQ63LiRJuWUNnh+/Jofq3yyjB/3ilb0iU1RlaGWSrtnisRKZdwhuqkT4SRySNeT523FP0A+jnxI96vyRLjswdRyuhVkeG2A5vzvaRFIx5N9FfnZuqovQGHELtqxisSNNGlnFoLTZrFTkWyLm/VrJtXhlrxiJd4zRXauRSH2UPvkA2jC7OVkfg4Vsf8GubhOllD+cC7zU+DMFBlWPkW5ZEsoitwNtc8/gfq0z6A87jBkXN0EST/NVyhupHl2UhuCv5wXP2Uwf4nV7++rPavDzAX/w5NybmIgRaCdTk5842PWJX1Gel/Xq+5EeL9zNxgvZGxOoib5Z20qnj5XMG5kdr5nF4KH1RTHge3j8saiKbNzfI3LyI0Pyr+JYZ0CcaPEM1NsB1MnlRc30tl/5dPZwUP6s25vOS9wqQo14xfK6XpV3sSgWNwof+5mqHEjTvLPdOqhwWDZBJ0h6GeW439efqQmzHREbmJQSdwo6WBqSNGDO9637KcfHNg2yzJ5gpaW/9f63pXBxmq9iUHR626UOXejCBmY+z8cnnFsWPKFy9RJY8b6f60XUhG0ZTRuhij/xHuzvCYo449tYxHG+/19VUBl0JujcTME+eOV+ZfOp00eq3X+0+U/lwduppeLjMYN+w43/aw2HHtn5lGldD7b8tFe7cP5vhubivw2KOeeKQUPpjQhboRDzaSftOuGvcMdymK8+lW9yB/07pQFbIAXPoa/6rghR7gZZ8k4/7XAdUsnLFW5fOEydcoYrXdc5hyIP62fUeJvSO/+zr6iAQdTaogbMkdEOp7M7QR/OS9un9VURwX/dvbwl5m/GTvxsPOc/eH/eCMmz3ttT7GvAby4ugayL5MCDLbrhZd/sIxuBuz6wcXNcLs+6QRzGpF0etppbTqfH398QZ3nx7N8HDdPtR3U3I46lnFjX9EyXjNV/xOPeX+5cWRpSOKplQXpF/Ta8rzIneGIlx7kEa6souReWQm5lwlvQM4lIbqQ7bmC4SJhOWQRLiyjZP6yVIAOZJwnLIGMc0sg/dxihrOLII1w5nVKKnZo6umF9CwU6dihQt6HBegm53ADv5ib8N2hmSf3mE11WzpPzny+xizYFHN+O27yioUTF1uum7bBZv10S2vD6bYipklgtU7IVHYMCFNsLRHho4jJtpZr2bFYO0kRrKwMJm9evWTCioVzxs6YOF5DOn10Ue7yf3cEn5rA2+p6AAAAAElFTkSuQmCC';

  function ensureNavLoadingEl() {
    var el = document.getElementById('adhelloNavLoading');
    if (el && el.querySelector('img.adhello-nav-loader-icon')) {
      // Keep portal class so desktop sidebar grid does not shove this off-center.
      el.classList.add('app-body-portal');
      return el;
    }
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'adhelloNavLoading';
    // app-body-portal: desktop body.app-with-sidebar crushes other body children into
    // grid-column 2 / height:0 — without this the loader sits off-center in the content pane.
    el.className = 'app-body-portal';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'Loading');
    el.innerHTML =
      '<div class="adhello-nav-loader">' +
        '<svg class="adhello-nav-loader-ring" viewBox="0 0 80 80" aria-hidden="true">' +
          '<circle class="adhello-nav-loader-track" cx="40" cy="40" r="34" fill="none" />' +
          '<circle class="adhello-nav-loader-arc" cx="40" cy="40" r="34" fill="none" />' +
        '</svg>' +
        '<img class="adhello-nav-loader-icon" src="' + NAV_LOADING_ICON_SRC +
          '" alt="" width="48" height="48" decoding="sync" />' +
        '<button type="button" class="adhello-nav-loader-retry hidden" id="adhelloNavLoadingRetry">Still loading — tap to retry</button>' +
      '</div>';
    // Tap frost to dismiss if nav stalled (overlay must receive pointer events when on).
    // During a real leave, early taps must NOT clear the frost — iOS already discarded the
    // outgoing page, so dismissing reveals a pure white void until HTML arrives.
    el.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.target && ev.target.id === 'adhelloNavLoadingRetry') {
        var pending = showNavLoading._pendingHref || '';
        hideNavLoading();
        try {
          // Retry must finish the hop the user clicked — reload() alone left them
          // stuck on the outgoing page (desktop "Still loading" trap).
          if (pending && pending !== window.location.href) {
            window.location.assign(pending);
          } else {
            window.location.reload();
          }
        } catch (e) { /* ignore */ }
        return;
      }
      if (showNavLoading._leaving) {
        var started = showNavLoading._shownAt || 0;
        // Desktop: allow dismiss sooner. iOS needs a longer lock to avoid white void.
        // Light SEO hops: shorter lock — frost was trapping Reviews/Q&A for too long.
        var pending = showNavLoading._pendingHref || '';
        var light = false;
        try {
          light = /\/(business-reviews|seo-qa|directory-seo|directory|local-seo|backlinks|seo-gap|reports|analytics|engagement)(\/|$)/.test(
            pending ? new URL(pending, window.location.origin).pathname : '',
          ) || /\/prospecting\/?(?:\?.*(?:tab=folders)|$)/.test(
            pending || '',
          );
        } catch (_) { light = false; }
        var lockMs = light
          ? (showNavLoading._isCoarsePointer === false ? 900 : 2000)
          : (showNavLoading._isCoarsePointer === false ? 2500 : 8000);
        if (Date.now() - started < lockMs) return;
      }
      hideNavLoading();
    });
    document.body.appendChild(el);
    return el;
  }

  function hideNavLoading() {
    clearTimeout(hideNavLoading._failSafe);
    hideNavLoading._failSafe = null;
    showNavLoading._leaving = false;
    showNavLoading._shownAt = 0;
    showNavLoading._pendingHref = '';
    document.documentElement.classList.remove('adhello-nav-loading');
    var el = document.getElementById('adhelloNavLoading');
    if (el) {
      el.classList.remove('is-on', 'is-stalled');
      var retry = el.querySelector('#adhelloNavLoadingRetry');
      if (retry) retry.classList.add('hidden');
    }
  }

  function isLikelyDesktopNav() {
    try {
      if (window.matchMedia && window.matchMedia('(max-width: 767px)').matches) return false;
      if (/iPhone|iPad|iPod/i.test(String(navigator.userAgent || ''))) return false;
    } catch (_) { /* ignore */ }
    return true;
  }

  /**
   * Full-page frosted loader (same as sidebar page changes).
   * @param {number|{failSafeMs?:number,untilPageShow?:boolean,href?:string}|null} [opts]
   *   - default / number / `{ failSafeMs }`: in-page work (short failsafe, default 3.5s)
   *   - `{ untilPageShow: true }`: real document navigation — keep frost until the next
   *     pageshow/load. After a short stall, desktop clears; iOS offers Retry.
   */
  function showNavLoading(opts) {
    document.documentElement.classList.add('adhello-nav-loading');
    var el = ensureNavLoadingEl();
    el.classList.remove('is-stalled');
    var retryBtn = el.querySelector('#adhelloNavLoadingRetry');
    if (retryBtn) retryBtn.classList.add('hidden');
    void el.offsetWidth;
    el.classList.add('is-on');
    clearTimeout(hideNavLoading._failSafe);
    var untilPageShow = !!(opts && typeof opts === 'object' && opts.untilPageShow);
    showNavLoading._leaving = untilPageShow;
    showNavLoading._shownAt = Date.now();
    showNavLoading._isCoarsePointer = !isLikelyDesktopNav();
    if (opts && typeof opts === 'object' && opts.href) {
      try {
        showNavLoading._pendingHref = new URL(String(opts.href), window.location.origin).href;
      } catch (_) {
        showNavLoading._pendingHref = String(opts.href || '');
      }
    }
    var desktopLeave = untilPageShow && isLikelyDesktopNav();
    var ms = 3500;
    var pendingHref = '';
    try {
      pendingHref = String((opts && opts.href) || showNavLoading._pendingHref || '');
    } catch (_) {
      pendingHref = '';
    }
    var lightDest = false;
    try {
      var pathOnly = pendingHref ? new URL(pendingHref, window.location.origin).pathname : '';
      lightDest = /\/(business-reviews|seo-qa|directory-seo|directory|local-seo|backlinks|seo-gap|reports|analytics|engagement)(\/|$)/.test(pathOnly)
        || /tab=folders/.test(pendingHref || '');
    } catch (_) {
      lightDest = false;
    }
    if (untilPageShow) {
      // Prefer frost until pageshow. Early peel (737) looked like "nothing opens";
      // never-clear stall (740) trapped the whole app behind the overlay.
      // Reviews/Q&A/Directory must not sit behind frost for many seconds — that looked
      // like "nothing works" even when HTML/hydrate was only briefly busy.
      if (lightDest) ms = desktopLeave ? 2200 : 3500;
      else ms = desktopLeave ? 8000 : 12000;
    } else if (typeof opts === 'number' && opts > 0) {
      ms = opts;
    } else if (opts && typeof opts.failSafeMs === 'number' && opts.failSafeMs > 0) {
      ms = opts.failSafeMs;
    }
    // Cap runaway overlays.
    if (untilPageShow) {
      ms = Math.min(ms, desktopLeave ? (lightDest ? 3500 : 12000) : (lightDest ? 5000 : 18000));
    } else if (!opts || (typeof opts !== 'number' && !(opts && opts.failSafeMs))) {
      ms = Math.min(ms, 3500);
    } else {
      ms = Math.min(ms, 120000);
    }
    // Leave-nav stall: show Retry only. Never auto location.assign/reload — that
    // aborted in-flight HTML for Today/Pipeline/Folders and forced manual refresh.
    hideNavLoading._failSafe = setTimeout(function () {
      if (untilPageShow && showNavLoading._leaving) {
        var stallEl = document.getElementById('adhelloNavLoading');
        if (stallEl) {
          stallEl.classList.add('is-stalled');
          var btn = stallEl.querySelector('#adhelloNavLoadingRetry');
          if (btn) btn.classList.remove('hidden');
          return;
        }
      }
      hideNavLoading();
    }, ms);
  }

  window.showNavLoading = showNavLoading;
  window.hideNavLoading = hideNavLoading;

  // Boot / restore: never leave a stuck frost from bfcache or a prior hop.
  hideNavLoading();

  function ensureNavProgressEl() {
    var el = document.getElementById('adhelloNavProgress');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'adhelloNavProgress';
    el.className = 'app-body-portal';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML =
      '<div class="adhello-nav-progress-bar" aria-hidden="true"></div>' +
      '<button type="button" class="adhello-nav-progress-retry hidden" id="adhelloNavProgressRetry">Still opening — tap to retry</button>';
    var retry = el.querySelector('#adhelloNavProgressRetry');
    if (retry) {
      retry.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var pending = showNavProgress._pendingHref || '';
        hideNavProgress();
        if (pending) {
          try { window.location.assign(pending); } catch (_) { window.location.href = pending; }
        } else {
          try { window.location.reload(); } catch (_) {}
        }
      });
    }
    document.body.appendChild(el);
    return el;
  }

  function hideNavProgress() {
    clearTimeout(hideNavProgress._stall);
    hideNavProgress._stall = null;
    showNavProgress._pendingHref = '';
    var el = document.getElementById('adhelloNavProgress');
    if (!el) return;
    el.classList.remove('is-on', 'is-stalled');
    el.setAttribute('aria-hidden', 'true');
    var retry = el.querySelector('#adhelloNavProgressRetry');
    if (retry) retry.classList.add('hidden');
  }

  /** Thin top progress for light hops — never covers the screen or steals taps. */
  function showNavProgress(href) {
    var el = ensureNavProgressEl();
    hideNavLoading();
    try {
      showNavProgress._pendingHref = href
        ? new URL(String(href), window.location.origin).href
        : '';
    } catch (_) {
      showNavProgress._pendingHref = String(href || '');
    }
    el.classList.add('is-on');
    el.classList.remove('is-stalled');
    el.setAttribute('aria-hidden', 'false');
    var retry = el.querySelector('#adhelloNavProgressRetry');
    if (retry) retry.classList.add('hidden');
    clearTimeout(hideNavProgress._stall);
    // Mobile: surface Retry sooner — without auto-assign (that aborted in-flight HTML).
    var stallMs = isLikelyDesktopNav() ? 4500 : 2800;
    hideNavProgress._stall = setTimeout(function () {
      var bar = document.getElementById('adhelloNavProgress');
      if (!bar || !bar.classList.contains('is-on')) return;
      bar.classList.add('is-stalled');
      var btn = bar.querySelector('#adhelloNavProgressRetry');
      if (btn) btn.classList.remove('hidden');
    }, stallMs);
  }

  /** Real evidence for menu hops: click → pageshow / hydrate (not code-review guesses). */
  var NAV_TIMING_KEY = 'adhelloNavTimingPending';
  function markNavLeave(href) {
    try {
      var leaveUrl = href ? new URL(href, window.location.origin) : null;
      var payload = {
        t0: Date.now(),
        from: window.location.pathname + window.location.search,
        to: leaveUrl ? leaveUrl.pathname + leaveUrl.search : String(href || ''),
        coarse: !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches),
        version: (document.documentElement && document.documentElement.getAttribute('data-app-version')) || '',
      };
      sessionStorage.setItem(NAV_TIMING_KEY, JSON.stringify(payload));
    } catch (_) {}
  }
  function postNavTiming(body) {
    try {
      var json = JSON.stringify(body || {});
      if (navigator.sendBeacon) {
        var blob = new Blob([json], { type: 'application/json' });
        navigator.sendBeacon('/nav-timing.json', blob);
        return;
      }
      fetch('/nav-timing.json', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: json,
        keepalive: true,
      }).catch(function () {});
    } catch (_) {}
  }
  function reportNavPageshow() {
    var raw = null;
    try {
      raw = sessionStorage.getItem(NAV_TIMING_KEY);
    } catch (_) {}
    if (!raw) return;
    var pending = null;
    try {
      pending = JSON.parse(raw);
    } catch (_) {
      pending = null;
    }
    if (!pending || !pending.t0) return;
    var pageshowMs = Date.now() - Number(pending.t0);
    var path = window.location.pathname + window.location.search;
    try {
      pending.pageshowAt = Date.now();
      pending.clickToPageshowMs = pageshowMs;
      pending.path = path;
      sessionStorage.setItem(NAV_TIMING_KEY, JSON.stringify(pending));
    } catch (_) {}
    postNavTiming({
      path: path,
      from: pending.from || '',
      version: pending.version || '',
      clickToPageshowMs: pageshowMs,
      coarse: !!pending.coarse,
    });
    if (window.location.search.indexOf('navDebug=1') >= 0) {
      try {
        console.info('[nav-timing] pageshow', path, pageshowMs + 'ms');
      } catch (_) {}
    }
  }
  function reportNavHydrate() {
    var raw = null;
    try {
      raw = sessionStorage.getItem(NAV_TIMING_KEY);
    } catch (_) {}
    if (!raw) return;
    var pending = null;
    try {
      pending = JSON.parse(raw);
    } catch (_) {
      pending = null;
    }
    if (!pending || !pending.t0) return;
    var hydrateMs = Date.now() - Number(pending.t0);
    var path = window.location.pathname + window.location.search;
    postNavTiming({
      path: path,
      from: pending.from || '',
      version: pending.version || '',
      clickToPageshowMs: pending.clickToPageshowMs != null ? pending.clickToPageshowMs : null,
      clickToHydrateMs: hydrateMs,
      coarse: !!pending.coarse,
    });
    try {
      sessionStorage.removeItem(NAV_TIMING_KEY);
    } catch (_) {}
    if (window.location.search.indexOf('navDebug=1') >= 0) {
      try {
        console.info('[nav-timing] hydrate', path, hydrateMs + 'ms');
      } catch (_) {}
    }
  }
  window.addEventListener('adhello:inbox-hydrated', reportNavHydrate);
  // Pages without hydrate still clear the pending mark after a short settle.
  window.setTimeout(function () {
    try {
      var raw = sessionStorage.getItem(NAV_TIMING_KEY);
      if (!raw) return;
      var pending = JSON.parse(raw);
      if (pending && pending.pageshowAt && Date.now() - pending.pageshowAt > 8000) {
        sessionStorage.removeItem(NAV_TIMING_KEY);
      }
    } catch (_) {}
  }, 9000);

  function clearNavOverlaysForLeave(href) {
    closeMobileMenu({ instant: true });
    var panel = document.getElementById('mobilePanel');
    if (panel) {
      panel.classList.add('hidden', 'opacity-0', 'pointer-events-none');
      panel.style.display = 'none';
      panel.style.pointerEvents = 'none';
    }
    document.body.classList.remove('overflow-hidden');
    document.documentElement.classList.remove('ws-settings-navigating');
    markNavLeave(href || '');
    // In-app same-origin hops: thin progress only (never full-screen frost).
    // Frost trapped taps (760) and skip-lists left gaps (history/sequences/sales).
    // Keep frost only for auth/logout/external leaves.
    var useProgress = false;
    try {
      var leaveUrl = href ? new URL(href, window.location.origin) : null;
      var leavePath = leaveUrl ? leaveUrl.pathname : '';
      var sameOrigin = !!(leaveUrl && leaveUrl.origin === window.location.origin);
      var isAuthLeave = /\/(login|logout|signup|auth|oauth)(\/|$)/i.test(leavePath);
      useProgress = sameOrigin && !isAuthLeave && leavePath.charAt(0) === '/';
    } catch (_) {
      useProgress = false;
    }
    if (useProgress) {
      hideNavLoading();
      showNavProgress(href || '');
      return;
    }
    hideNavProgress();
    // Frost stays until next pageshow — do not preventDefault (browser owns nav).
    // Stall shows Retry only (never auto-assign).
    showNavLoading({ untilPageShow: true, href: href || '' });
  }

  if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openMobileMenu();
    });
  }
  if (closeMobileMenuBtn) {
    closeMobileMenuBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      closeMobileMenu();
    });
  }
  if (mobileMenu) {
    mobileMenu.addEventListener('click', function (e) {
      if (e.target === mobileMenu) closeMobileMenu();
    });
    mobileMenu.querySelectorAll('a,button').forEach(function (el) {
      if (el.id === 'closeMobileMenu' || el.id === 'mobileMenuBtn') return;
      if (el.id === 'wsSwitcherBtn' || el.closest('#wsSwitcherMenu')) return;
      if (el.classList && el.classList.contains('theme-toggle-btn')) return;
      if (el.hasAttribute('data-sidebar-new-toggle')) return;
      if (el.hasAttribute('data-get-app-share')) return;
      el.addEventListener('click', function (ev) {
        var href = el.getAttribute && el.getAttribute('href');
        var leaving = el.tagName === 'A' && href && href.charAt(0) !== '#' && !el.hasAttribute('download')
          && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || el.target === '_blank');
        if (leaving) {
          // Instantly hiding the drawer (clearNavOverlaysForLeave) cancels iOS's
          // default <a> navigation. preventDefault + immediate assign is the only
          // reliable hop — a delayed 5s assign (pre-777) aborted slow HTML; no
          // assign (777) left Reviews/Q&A stuck on the outgoing page.
          ev.preventDefault();
          var abs = href;
          try {
            abs = new URL(href, window.location.origin).href;
          } catch (_) {
            abs = href;
          }
          clearTimeout(clearNavOverlaysForLeave._menuNavWatch);
          clearNavOverlaysForLeave._menuNavWatch = null;
          clearNavOverlaysForLeave(abs);
          try {
            window.location.assign(abs);
          } catch (_) {
            window.location.href = abs;
          }
        } else closeMobileMenu();
      });
    });
  }

  // In-app nav: close overlays + show progress; do not preventDefault (breaks iOS nav).
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    if (e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
    if (a.hasAttribute('download') || a.hasAttribute('data-no-nav-progress')) return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0) return;
    try {
      var u = new URL(href, window.location.origin);
      if (u.origin !== window.location.origin) return;
      if (u.pathname === window.location.pathname && u.search === window.location.search && u.hash) return;
      clearNavOverlaysForLeave(u.href);
    } catch (_) {
      return;
    }
  }, true);

  window.addEventListener('pageshow', function () {
    hideNavLoading();
    hideNavProgress();
    closeMobileMenu({ instant: true });
    clearTimeout(clearNavOverlaysForLeave._menuNavWatch);
    clearNavOverlaysForLeave._menuNavWatch = null;
    reportNavPageshow();
  });
  window.addEventListener('load', function () {
    hideNavLoading();
    hideNavProgress();
  });
  window.hideNavProgress = hideNavProgress;
  window.showNavProgress = showNavProgress;
  window.reportNavHydrate = reportNavHydrate;
  // Do not clear frost on tab focus while a leave nav is in flight — that revealed
  // the iOS white void under the spinner (blank screen after 1.0.673).
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !showNavLoading._leaving) hideNavLoading();
  });
  // In-app link clicks that never leave (preventDefault later) used to leave the frost up.
  // The capture listener paints the infinite progress bar before that preventDefault.
  // Leaving the bar up looked like a refresh, and Retry then location.reload()'d.
  // Mobile menu hops preventDefault and assign — keep their bar.
  document.addEventListener(
    'click',
    function (e) {
      if (!e.defaultPrevented) return;
      var el = document.getElementById('adhelloNavLoading');
      if (el && el.classList.contains('is-on')) hideNavLoading();
      var t = e.target;
      var menuHop = t && t.closest && t.closest('#mobileMenu a[href]');
      if (!menuHop) hideNavProgress();
    },
    false
  );

  // Get the app / Share → native share or copy. Never navigate to /today as a fallback.
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-get-app-share]');
    if (!btn) return;

    var standalone =
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    var shareOnly = btn.getAttribute('data-get-app-share') === 'only' ||
      !!btn.getAttribute('data-get-app-share-url');

    // Installed PWA + sidebar "Get the app" → open the install page (already on device).
    if (standalone && !shareOnly) return;

    e.preventDefault();
    e.stopPropagation();
    closeMobileMenu();

    var title = btn.getAttribute('data-get-app-share-title')
      || (document.querySelector('.sidebar-ws-text .truncate') || {}).textContent
      || 'AdHello';
    var shareUrl = btn.getAttribute('data-get-app-share-url') || '';
    if (!shareUrl) {
      var href = btn.getAttribute('href') || '';
      if (href && href.charAt(0) === '/' && href.indexOf('/get-app') !== 0) {
        shareUrl = window.location.origin + href;
      } else if (href && /^https?:\/\//i.test(href)) {
        shareUrl = href;
      }
    }
    if (!shareUrl) shareUrl = window.location.origin + '/today';

    var invite = btn.getAttribute('data-get-app-share-text')
      || 'Here is a link to view and save your reviews app!';
    invite = String(invite).trim() || 'Here is a link to view and save your reviews app!';
    // Clipboard / SMS body: invite + URL. Share sheet also gets title + url for OG unfurl.
    var shareBody = invite + '\n' + shareUrl;

    var payload = {
      title: String(title).trim() || 'AdHello',
      text: shareBody,
      url: shareUrl,
    };

    function copiedFlash() {
      var prev = btn.getAttribute('data-share-label') || btn.textContent;
      if (!btn.getAttribute('data-share-label')) btn.setAttribute('data-share-label', prev);
      var label = btn.querySelector('[data-get-app-share-label]') || btn;
      if (label !== btn && label.textContent) label.textContent = 'Invite copied';
      else if (btn.tagName === 'BUTTON' || btn.getAttribute('role') === 'button') btn.textContent = 'Invite copied';
      setTimeout(function () {
        var original = btn.getAttribute('data-share-label');
        if (!original) return;
        if (label !== btn && label.tagName) label.textContent = original;
        else if (btn.tagName === 'BUTTON' || btn.getAttribute('role') === 'button') btn.textContent = original;
      }, 2000);
    }

    function copyFallback() {
      var done = function () { copiedFlash(); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(shareBody).then(done).catch(function () {
          window.prompt('Copy invite', shareBody);
        });
      }
      window.prompt('Copy invite', shareBody);
      return Promise.resolve();
    }

    if (typeof navigator.share === 'function') {
      navigator.share(payload).catch(function (err) {
        // AbortError = user cancelled; other failures → copy so we never dump them on Today.
        if (err && err.name === 'AbortError') return;
        copyFallback();
      });
      return;
    }
    copyFallback();
  });

  // Swipe right anywhere to pull the menu open, swipe left to push it closed (like the X app).
  // The panel follows the finger; release past ~35% or with a flick to finish.
  if (mobileMenu && mobileMenuPanel && window.matchMedia) {
    var phoneMq = window.matchMedia('(max-width: 767px)');
    var NO_SWIPE = 'input, textarea, select, [contenteditable="true"], canvas, video, [role="dialog"], [role="slider"], ' +
      '.leaflet-container, .gm-style, [data-no-swipe-nav]';
    // iOS Safari / Chrome use a swipe from the left edge for "back". Claiming touches that start in this
    // strip (preventDefault on touchstart) keeps that swipe for the menu; taps and vertical drags in the
    // strip are replayed by hand below.
    var EDGE_PX = 30;
    var drag = null;

    function scrollParent(el) {
      for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1) {
          var oy = window.getComputedStyle(n).overflowY;
          if (oy === 'auto' || oy === 'scroll') return n;
        }
      }
      return document.scrollingElement || document.documentElement;
    }

    function isOpen() {
      return !mobileMenu.classList.contains('hidden') && !mobileMenu.classList.contains('opacity-0');
    }

    function inHorizontalScroller(el) {
      for (var n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1) {
          var ox = window.getComputedStyle(n).overflowX;
          if (ox === 'auto' || ox === 'scroll') return true;
        }
      }
      return false;
    }

    function setDragPosition(offset) {
      var w = drag.width;
      var x = Math.max(-w, Math.min(0, offset));
      mobileMenuPanel.style.transform = 'translateX(' + x + 'px)';
      mobileMenu.style.opacity = String(1 + x / w);
    }

    function clearDragStyles() {
      mobileMenuPanel.style.transition = '';
      mobileMenuPanel.style.transform = '';
      mobileMenu.style.transition = '';
      mobileMenu.style.opacity = '';
    }

    document.addEventListener('touchstart', function (e) {
      drag = null;
      if (!phoneMq.matches || e.touches.length !== 1) return;
      var t = e.touches[0];
      var open = isOpen();
      var target = e.target;
      var edge = false;
      // Never claim touches that start on controls — open or closed.
      // The hamburger lives in the left EDGE_PX strip; claiming it + preventDefault
      // ate the click (menu would not open). Same for nav links when the drawer is open.
      if (target && target.closest) {
        if (target.closest('a[href], button, summary, label, input, textarea, select, [role="button"]')) {
          return;
        }
      }
      if (open) {
        // Drawer open: only swipe-close from the dimmed backdrop. Pan gestures that
        // start on the panel (padding between links) called preventDefault and ate
        // the next Reviews/Q&A tap — menu stayed open with the row stuck :active.
        if (!(target === mobileMenu || (target && target.id === 'mobileMenu'))) {
          return;
        }
      } else {
        // Stale overflow lock (aborted swipe) with menu closed blocked re-open.
        if (document.body.classList.contains('overflow-hidden')) {
          if (mobileMenu.classList.contains('hidden')) {
            document.body.classList.remove('overflow-hidden');
          } else {
            return;
          }
        }
        if (target.closest && target.closest(NO_SWIPE)) return;
        edge = t.clientX <= EDGE_PX;
        if (!edge && inHorizontalScroller(target)) return;
      }
      drag = { x0: t.clientX, y0: t.clientY, t0: Date.now(), open: open, active: false, dead: false, edge: edge, target: target, width: mobileMenuPanel.offsetWidth || 288 };
      if (edge && e.cancelable) {
        e.preventDefault();
        drag.scroller = scrollParent(target);
        drag.scrollTop0 = drag.scroller.scrollTop;
      }
    }, { passive: false });

    document.addEventListener('touchmove', function (e) {
      if (!drag) return;
      var t = e.touches[0];
      var dx = t.clientX - drag.x0;
      var dy = t.clientY - drag.y0;
      if (drag.dead) {
        if (drag.scroller) drag.scroller.scrollTop = drag.scrollTop0 - dy;
        return;
      }
      if (!drag.active) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        var wantsOpen = !drag.open && dx > 0;
        var wantsClose = drag.open && dx < 0;
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || !(wantsOpen || wantsClose)) {
          drag.dead = true;
          drag.moved = true;
          return;
        }
        drag.active = true;
        drag.x0 = t.clientX;
        mobileMenuPanel.style.transition = 'none';
        mobileMenu.style.transition = 'none';
        if (!drag.open) {
          document.dispatchEvent(new CustomEvent('adhello:nav-popover', { detail: { id: 'mobile-menu' } }));
          mobileMenu.style.opacity = '0';
          mobileMenu.classList.remove('hidden', 'pointer-events-none');
          document.body.classList.add('overflow-hidden');
        }
        dx = 0;
      }
      e.preventDefault();
      drag.lastDx = dx;
      drag.lastT = Date.now();
      setDragPosition(drag.open ? dx : dx - drag.width);
    }, { passive: false });

    function endDrag(e) {
      if (!drag || !drag.active) {
        // A tap in the claimed edge strip lost its native click; replay it.
        if (drag && drag.edge && !drag.moved && e && e.type === 'touchend' && drag.target) {
          var tapTarget = drag.target.nodeType === 1 ? drag.target : drag.target.parentElement;
          if (tapTarget) {
            if (typeof tapTarget.focus === 'function') tapTarget.focus();
            tapTarget.click();
          }
        }
        drag = null;
        return;
      }
      var dx = drag.lastDx || 0;
      var velocity = dx / Math.max(1, (drag.lastT || Date.now()) - drag.t0);
      var travelled = Math.abs(dx) / drag.width;
      var finish = travelled > 0.35 || Math.abs(velocity) > 0.5;
      var shouldOpen = drag.open ? !finish : finish;
      // Let the transition run from the dragged position to the final one.
      void mobileMenuPanel.offsetWidth;
      clearDragStyles();
      if (shouldOpen) openMobileMenu();
      else closeMobileMenu();
      drag = null;
    }

    document.addEventListener('touchend', endDrag, { passive: true });
    document.addEventListener('touchcancel', endDrag, { passive: true });
  }
})();
(function () {
  var btn = document.getElementById('userMenuBtn');
  var panel = document.getElementById('userMenuPanel');
  function closeMenu() {
    if (!panel || !btn) return;
    panel.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  }
  if (btn && panel) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      panel.classList.toggle('hidden');
      var isOpen = !panel.classList.contains('hidden');
      btn.setAttribute('aria-expanded', isOpen.toString());
      if (isOpen) {
        document.dispatchEvent(new CustomEvent('adhello:nav-popover', { detail: { id: 'user-menu' } }));
      }
    });
    document.addEventListener('click', closeMenu);
    document.addEventListener('adhello:nav-popover', function (e) {
      if (!e.detail || e.detail.id !== 'user-menu') closeMenu();
    });
    panel.addEventListener('click', function (e) { e.stopPropagation(); });
  }
  var spModal = document.getElementById('softphoneModal');
  (function mountSoftphoneAboveLeadPanel() {
    if (!spModal) return;
    var host = document.getElementById('softphonePortal');
    if (!host) {
      host = document.createElement('div');
      host.id = 'softphonePortal';
      host.className = 'app-body-portal';
      document.body.appendChild(host);
    }
    if (spModal.parentElement !== host) host.appendChild(spModal);
  })();
  var spMobileBackdrop = document.getElementById('softphoneMobileBackdrop');
  var spPanel = document.getElementById('softphonePanel');
  var spModeLine = document.getElementById('softphoneModeLine');
  var spCallModeSelect = document.getElementById('softphoneCallModeSelect');
  var spCallModeSaveHint = document.getElementById('softphoneCallModeSaveHint');
  var spAgentPhone = document.getElementById('softphoneAgentPhone');
  var spCallModeLocked = !!(spCallModeSelect && spCallModeSelect.disabled);
  var spOpen = document.getElementById('navSoftphoneOpen');
  var spOpenIcon = spOpen ? spOpen.querySelector('svg') : null;
  var spOpenMobile = document.getElementById('navSoftphoneOpenMobile');
  var spClose = document.getElementById('softphoneClose');
  var spDockRight = document.getElementById('softphoneDockRight');
  var spDragHandle = document.getElementById('softphoneDragHandle');
  var SOFTPHONE_POS_KEY = 'adhelloSoftphonePos';
  var SOFTPHONE_COMPACT_POS_KEY = 'adhelloSoftphoneCompactPos';
  var SOFTPHONE_FOCUS_EXPANDED_KEY = 'adhelloSoftphoneFocusExpanded';
  function isFocusModePage() {
    try {
      var p = String(window.location.pathname || '');
      return p === '/focus' || p.indexOf('/focus/') === 0;
    } catch (_) {
      return false;
    }
  }
  function isSoftphoneCompactEligible() {
    return isFocusModePage() && !isSoftphoneMobileViewport();
  }
  function readSoftphoneFocusExpanded() {
    try {
      return sessionStorage.getItem(SOFTPHONE_FOCUS_EXPANDED_KEY) === '1';
    } catch (_) {
      return false;
    }
  }
  function writeSoftphoneFocusExpanded(on) {
    try {
      if (on) sessionStorage.setItem(SOFTPHONE_FOCUS_EXPANDED_KEY, '1');
      else sessionStorage.removeItem(SOFTPHONE_FOCUS_EXPANDED_KEY);
    } catch (_) {}
  }
  function applySoftphoneCompactLayout() {
    if (!spPanel || !softphoneSession.compact) return;
    clearSoftphonePanelLayout();
    var saved = null;
    try {
      var raw = localStorage.getItem(SOFTPHONE_COMPACT_POS_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (_) {
      saved = null;
    }
    if (
      saved &&
      typeof saved.left === 'number' &&
      typeof saved.top === 'number' &&
      !isNaN(saved.left) &&
      !isNaN(saved.top)
    ) {
      var maxL = Math.max(8, window.innerWidth - 220);
      var maxT = Math.max(8, window.innerHeight - 72);
      var left = Math.max(8, Math.min(Math.round(saved.left), maxL));
      var top = Math.max(8, Math.min(Math.round(saved.top), maxT));
      spPanel.style.setProperty('left', left + 'px', 'important');
      spPanel.style.setProperty('top', top + 'px', 'important');
      spPanel.style.setProperty('right', 'auto', 'important');
      spPanel.style.setProperty('bottom', 'auto', 'important');
    } else {
      spPanel.style.setProperty('left', 'auto', 'important');
      spPanel.style.setProperty('right', '0.75rem', 'important');
      spPanel.style.setProperty('top', 'auto', 'important');
      spPanel.style.setProperty('bottom', '1rem', 'important');
    }
    spPanel.style.setProperty('width', 'min(calc(100vw - 1.5rem), 22rem)', 'important');
    spPanel.style.setProperty('height', 'auto', 'important');
    spPanel.style.setProperty('max-height', 'none', 'important');
  }
  function syncSoftphoneCompactBarUi() {
    var spCompactBar = document.getElementById('softphoneCompactBar');
    var spCompactName = document.getElementById('softphoneCompactName');
    var spCompactStatus = document.getElementById('softphoneCompactStatus');
    var spCompactTimer = document.getElementById('softphoneCompactTimer');
    var spCompactHangup = document.getElementById('softphoneCompactHangup');
    if (!spCompactBar) return;
    var title = String(softphoneSession.leadTitle || '').trim();
    if (!title && softphoneSession.leadKey) {
      title = resolveSoftphoneLeadTitle(softphoneSession.leadKey, spTo ? spTo.value : '');
    }
    if (!title && spTo) {
      title = resolveSoftphoneLeadTitle('', spTo.value);
    }
    if (spCompactName) {
      spCompactName.textContent = title || 'Dialer';
      spCompactName.title = title || '';
    }
    var state = String(softphoneSession.state || 'idle').toLowerCase();
    var statusLabel = state;
    if (state === 'dialing') statusLabel = softphoneSession.stateVerbose || 'dialing';
    else if (state === 'in_call') {
      statusLabel = softphoneIsDeviceHandoffActive()
        ? 'on phone'
        : softphoneSession.hold
          ? 'on hold'
          : 'connected';
    } else if (state === 'ready') statusLabel = 'ready';
    else if (state === 'ended') statusLabel = 'wrap-up';
    if (spCompactStatus) {
      spCompactStatus.textContent = statusLabel;
      spCompactStatus.setAttribute('data-state', state);
    }
    if (spCompactTimer) {
      spCompactTimer.textContent =
        softphoneIsDeviceHandoffActive()
          ? '—'
          : spTimer
            ? spTimer.textContent
            : '00:00';
    }
    if (spCompactHangup) {
      var showHangup = state === 'dialing' || state === 'in_call' || state === 'ended';
      spCompactHangup.classList.toggle('hidden', !showHangup);
      spCompactHangup.disabled = state === 'ended' && !softphoneSession.wrapRequired;
      if (softphoneIsDeviceHandoffActive()) {
        spCompactHangup.textContent = 'Done';
      } else if (state === 'in_call' || state === 'dialing') {
        spCompactHangup.textContent = 'Hang up';
      }
    }
  }
  function updateSoftphoneMinimizeBtnUi() {
    var spMinimize = document.getElementById('softphoneMinimizeBtn');
    if (!spMinimize) return;
    var onFocus = isSoftphoneCompactEligible();
    var modalOpen = spModal && !spModal.classList.contains('hidden');
    var show = onFocus && modalOpen && !softphoneSession.compact;
    spMinimize.classList.toggle('hidden', !show);
    spMinimize.setAttribute('aria-pressed', softphoneSession.compact ? 'true' : 'false');
    spMinimize.setAttribute('title', softphoneSession.compact ? 'Minimized' : 'Minimize to compact bar');
  }
  function setSoftphoneCompact(on, opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    if (!spPanel) return;
    var next = !!on;
    if (next && !isSoftphoneCompactEligible()) return;
    if (next === softphoneSession.compact) {
      syncSoftphoneCompactBarUi();
      updateSoftphoneMinimizeBtnUi();
      return;
    }
    softphoneSession.compact = next;
    spPanel.classList.toggle('softphone-panel--compact', next);
    if (next) {
      if (spPanel.classList.contains('softphone-panel--expanded')) {
        spPanel.classList.remove('softphone-panel--expanded');
      }
      applySoftphoneCompactLayout();
      if (opts.userExpanded === false) writeSoftphoneFocusExpanded(false);
    } else {
      if (opts.userExpanded) writeSoftphoneFocusExpanded(true);
      applySoftphoneOpenPosition();
    }
    syncSoftphoneCompactBarUi();
    updateSoftphoneMinimizeBtnUi();
  }
  function maybeAutoCompactSoftphone() {
    if (!isSoftphoneCompactEligible()) {
      if (softphoneSession.compact) setSoftphoneCompact(false);
      return;
    }
    if (readSoftphoneFocusExpanded()) return;
    if (!spModal || spModal.classList.contains('hidden')) return;
    setSoftphoneCompact(true);
  }
  window.__adhelloSetSoftphoneCompact = setSoftphoneCompact;
  var spStatus = document.getElementById('softphoneStatus');
  var spStatusPill = document.getElementById('softphoneStatusPill');
  var spTimer = document.getElementById('softphoneTimer');
  var navCallBtn = document.getElementById('navCallStatusBtn');
  var navCallLine = document.getElementById('navCallStatusLine');
  var navCallDot = document.getElementById('navCallStatusDot');
  var spAudioPulse = document.getElementById('softphoneAudioPulse');
  var spLive = document.getElementById('softphoneLiveAnnouncer');
  var spFrom = document.getElementById('softphoneFromNumber');
  var spOutboundMeta = document.getElementById('softphoneOutboundMeta');
  var spTo = document.getElementById('softphoneToNumber');
  var spCalleeName = document.getElementById('softphoneCalleeName');
  var spBizReview = document.getElementById('softphoneBizReview');
  var spBizName = document.getElementById('softphoneBizName');
  var spBizAddress = document.getElementById('softphoneBizAddress');
  var spBizReviewStars = document.getElementById('softphoneBizReviewStars');
  var spBizReviewScore = document.getElementById('softphoneBizReviewScore');
  var spBizReviewFresh = document.getElementById('softphoneBizReviewFresh');
  var spLeadNav = document.getElementById('softphoneLeadNav');
  var spLeadNavLabel = document.getElementById('softphoneLeadNavLabel');
  var spPrevLeadBtn = document.getElementById('softphonePrevLeadBtn');
  var spNextLeadBtn = document.getElementById('softphoneNextLeadBtn');
  var spCall = document.getElementById('softphoneCallBtn');
  var spVm = document.getElementById('softphoneVmBtn');
  var spKeys = document.querySelectorAll('.softphone-key');
  var spRecentList = document.getElementById('softphoneRecentList');
  var spCallState = document.getElementById('softphoneCallState');
  var spMute = document.getElementById('softphoneMuteBtn');
  var spHold = document.getElementById('softphoneHoldBtn');
  var spHangup = document.getElementById('softphoneHangupBtn');
  var spRedial = document.getElementById('softphoneRedialBtn');
  var spKeypad = document.getElementById('softphoneKeypadBtn');
  var spTransfer = document.getElementById('softphoneTransferBtn');
  var spRecord = document.getElementById('softphoneRecordBtn');
  var spSpeaker = document.getElementById('softphoneSpeakerBtn');
  var spVmNow = document.getElementById('softphoneVmNowBtn');
  var spDisposition = document.getElementById('softphoneDisposition');
  var spNotes = document.getElementById('softphoneNotes');
  var spStatusSelect = document.getElementById('softphoneStatusSelect');
  var spQuickLogRow = document.getElementById('softphoneQuickLogRow');
  var spFollowupStrip = document.getElementById('softphoneFollowupStrip');
  var spFollowupEnable = document.getElementById('softphoneFollowupEnable');
  var spFollowupWrap = document.getElementById('softphoneFollowupWrap');
  var spFollowupAt = document.getElementById('softphoneFollowupAt');
  var spFollowupPresets = document.querySelectorAll('.softphone-followup-preset');
  var spDnc = document.getElementById('softphoneDoNotCall');
  var spWrapPanel = document.getElementById('softphoneWrapPanel');
  var spWrapLeadHint = document.getElementById('softphoneWrapLeadHint');
  var spWrapFeedback = document.getElementById('softphoneWrapFeedback');
  var spPushGhl = document.getElementById('softphonePushGhlBtn');
  var spAiSummary = document.getElementById('softphoneAiSummaryBtn');
  var spCompleteWrap = document.getElementById('softphoneCompleteWrapBtn');
  var spSyncGhlOnDone = document.getElementById('softphoneSyncGhlOnDone');
  var SOFTPHONE_SYNC_GHL_ON_DONE_KEY = 'adhello-softphone-sync-ghl-on-done';
  function syncSoftphoneDoneLabel() {
    if (!spCompleteWrap || window.__softphonePushGhlInFlight) return;
    var sync = !!(spSyncGhlOnDone && spSyncGhlOnDone.checked);
    spCompleteWrap.textContent = sync ? 'Done · Save & sync GHL' : 'Done · Save';
    spCompleteWrap.title = sync
      ? 'Save the quick log and notes to this lead, then sync to Go High Level'
      : 'Save the quick log and notes to this lead';
  }
  var spSkipWrap = document.getElementById('softphoneSkipWrapBtn');
  var spNextStep = document.getElementById('softphoneNextStep');
  var spScrollHint = document.getElementById('softphoneScrollHint');
  var spKeypadTab = document.getElementById('softphoneTabKeypad');
  var spKeypadScroll = spKeypadTab ? spKeypadTab.querySelector('.softphone-keypad-scroll') : null;
  var spQuickLogBar = document.getElementById('softphoneQuickLogBar');
  var spInCallBar = document.getElementById('softphoneInCallBar');
  var spRemoteAudio = document.getElementById('softphoneRemoteAudio');
  var spLocalAudio = document.getElementById('softphoneLocalAudio');
  var spEnableAudioBtn = document.getElementById('softphoneEnableAudioBtn');
  var spCallAudioMode = document.getElementById('softphoneCallAudioMode');
  var spTestMicBtn = document.getElementById('softphoneTestMicBtn');
  var spSoundcheckBtn = document.getElementById('softphoneSoundcheckBtn');
  var spSoundcheckAudio = document.getElementById('softphoneSoundcheckAudio');
  var spMicLevelWrap = document.getElementById('softphoneMicLevelWrap');
  var spMicLevelFill = document.getElementById('softphoneMicLevelFill');
  var spMicLevelLabel = document.getElementById('softphoneMicLevelLabel');
  var spMicSelect = document.getElementById('softphoneMicSelect');
  var spSpeakerSelect = document.getElementById('softphoneSpeakerSelect');
  var spMicStatus = document.getElementById('softphoneMicStatus');
  var spPreferredMicId = '';
  var spPreferredSpeakerId = '';
  var SOFTPHONE_AUDIO_PREFS_KEY = 'adhelloSoftphoneAudioPrefs';
  var softphoneSoundcheckState = { active: false, cancel: false, raf: null };
  var SOFTPHONE_RECENT_KEY = 'softphoneRecentNumbers';
  var spRelayWebrtc = false;
  var spSignalwireNumbers = [];
  var spBankNumbers = [];
  var spWorkspaceCallMode = 'cloud_dial';
  var spDefaultFrom = '';
  var spActiveFrom = '';
  var spLeadCallerId = '';
  var spAgentPhoneCached = '';
  var spCallerIdSelect = document.getElementById('softphoneCallerIdSelect');
  var spCallerIdMobileWrap = document.getElementById('softphoneCallerIdMobileWrap');
  var spCallerIdMobile = document.getElementById('softphoneCallerIdMobile');
  var spCallerIdMobileSave = document.getElementById('softphoneCallerIdMobileSave');
  var spCallerIdMobileHint = document.getElementById('softphoneCallerIdMobileHint');
  var spAgentRingWrap = document.getElementById('softphoneAgentRingWrap');
  var spAgentRingLine = document.getElementById('softphoneAgentRingLine');
  var spAgentRingHint = document.getElementById('softphoneAgentRingHint');
  var spAgentRingFixBtn = document.getElementById('softphoneAgentRingFixBtn');
  var softphoneSession = {
    state: 'idle',
    muted: false,
    hold: false,
    wrapRequired: false,
    activeNumber: '',
    callSid: '',
    hangupInFlight: false,
    recordingSid: '',
    recordingPending: false,
    pollTimer: null,
    webrtcDialWatchdog: null,
    webrtcDialHardStop: null,
    dialWatchdog: null,
    callBtnHtml: '',
    vmBtnHtml: '',
    webrtcSkipDeviceRetry: false,
    webrtcCloudFallback: false,
    dialMode: '',
    agentTo: '',
    timerTicker: null,
    startedAtMs: 0,
    stateVerbose: '',
    speaker: false,
    webrtc: false,
    relayClient: null,
    relayCall: null,
    isCloudPstn: false,
    leadKey: '',
    leadTitle: '',
    leadAddress: '',
    wasInCall: false,
    audioPrimed: false,
    remoteAudioWatchdog: null,
    focusDialQueue: [],
    focusDialIndex: 0,
    compact: false,
    deviceHandoffPending: false,
    deviceHandoffAt: 0,
    deviceHandoffHiddenAt: 0,
  };
  var RELAY_SDK_SRC = 'https://unpkg.com/@signalwire/js@1.5.0/dist/index.min.js';
  function loadRelayScript() {
    return new Promise(function (resolve, reject) {
      if (typeof window.Relay !== 'undefined') return resolve();
      var existing = document.querySelector('script[data-signalwire-relay]');
      if (existing) {
        existing.addEventListener('load', function () { resolve(); });
        existing.addEventListener('error', reject);
        return;
      }
      var s = document.createElement('script');
      s.src = RELAY_SDK_SRC;
      s.async = true;
      s.setAttribute('data-signalwire-relay', '1');
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('Failed to load SignalWire Relay SDK.')); };
      document.head.appendChild(s);
    });
  }
  function softphoneClearWebrtcSession() {
    webrtcClearDialWatchdog();
    clearSoftphoneRemoteAudioWatchdog();
    showSoftphoneEnableAudioBtn(false);
    try {
      if (softphoneSession.relayClient) {
        softphoneSession.relayClient.disconnect();
      }
    } catch (e) {}
    softphoneSession.relayClient = null;
    softphoneSession.relayCall = null;
    softphoneSession.webrtc = false;
  }
  function softphoneDestroyWebrtc() {
    webrtcClearDialWatchdog();
    try {
      if (softphoneSession.relayCall) {
        softphoneSession.relayCall.hangup({ cause: 'NORMAL_CLEARING' }, true);
      }
    } catch (e) {}
    softphoneSession.relayCall = null;
    try {
      if (softphoneSession.relayClient) {
        softphoneSession.relayClient.disconnect();
      }
    } catch (e) {}
    softphoneSession.relayClient = null;
    softphoneSession.webrtc = false;
  }
  function webrtcClearDialWatchdog() {
    if (softphoneSession.webrtcDialWatchdog) {
      clearTimeout(softphoneSession.webrtcDialWatchdog);
      softphoneSession.webrtcDialWatchdog = null;
    }
    if (softphoneSession.webrtcDialHardStop) {
      clearTimeout(softphoneSession.webrtcDialHardStop);
      softphoneSession.webrtcDialHardStop = null;
    }
  }
  function softphoneRestoreDialButtons() {
    if (spCall) {
      spCall.disabled = softphoneSession.state === 'dialing';
      if (softphoneSession.callBtnHtml) {
        spCall.innerHTML = softphoneSession.callBtnHtml;
        softphoneSession.callBtnHtml = '';
      }
    }
    if (spVm) {
      spVm.disabled = softphoneSession.state === 'dialing';
      if (softphoneSession.vmBtnHtml) {
        spVm.innerHTML = softphoneSession.vmBtnHtml;
        softphoneSession.vmBtnHtml = '';
      }
    }
  }
  function softphoneForceAbortDial(msg, opts) {
    opts = opts || {};
    webrtcClearDialWatchdog();
    if (softphoneSession.dialWatchdog) {
      clearTimeout(softphoneSession.dialWatchdog);
      softphoneSession.dialWatchdog = null;
    }
    softphoneStopPolling();
    softphoneStopDialInPolling();
    var sidToKill = String(softphoneSession.callSid || '').trim();
    softphoneSession.pstnStatusSinceMs = 0;
    softphoneSession.pstnLastStatus = '';
    softphoneSession.pstnTo = '';
    softphoneSession.pstnFrom = '';
    try {
      if (softphoneSession.relayCall) {
        softphoneSession.relayCall.hangup({ cause: 'NORMAL_CLEARING' }, true);
      }
    } catch (_) {}
    softphoneClearWebrtcSession();
    softphoneSession.callSid = '';
    softphoneSession.isCloudPstn = false;
    softphoneSession.hangupInFlight = false;
    softphoneSession.webrtcCloudFallback = false;
    softphoneSession.webrtcSkipDeviceRetry = false;
    softphoneSession.stateVerbose = '';
    softphoneSession.startedAtMs = 0;
    softphoneSession.wasInCall = false;
    softphoneSession.dialInNumber = '';
    softphoneSession.deviceHandoffPending = false;
    softphoneSession.deviceHandoffAt = 0;
    softphoneSession.deviceHandoffHiddenAt = 0;
    softphoneResetRecordingState();
    softphoneSetWrapRequired(false);
    softphoneSetCallState(opts.idle ? 'idle' : 'ready');
    softphoneSetTimerSeconds(0);
    softphoneRestoreDialButtons();
    updateSoftphoneRedialUi();
    updateSoftphoneHangupButtonLabel();
    softphoneSetStatus(msg || 'Dial canceled. You can call again.', !!opts.isError);
    // Always tear down the PSTN leg + agent session — abandoning the UI left
    // SignalWire calls stuck at "initiated" and blocked the next ring.
    if (sidToKill) {
      requestSoftphoneCloudHangup(sidToKill).catch(function () {});
    }
    fetch('/leads/telephony/session/end', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{}',
    }).catch(function () {});
  }
  function softphoneClearMasterDialWatchdog() {
    if (softphoneSession.dialWatchdog) {
      clearTimeout(softphoneSession.dialWatchdog);
      softphoneSession.dialWatchdog = null;
    }
  }
  function softphoneStartMasterDialWatchdog(ms) {
    softphoneClearMasterDialWatchdog();
    var timeoutMs = typeof ms === 'number' && ms > 0 ? ms : 45000;
    softphoneSession.dialWatchdog = setTimeout(function () {
      softphoneSession.dialWatchdog = null;
      if (softphoneSession.state !== 'dialing') return;
      softphoneForceAbortDial(
        'Call setup timed out. Tap Call to try again. If your phone never rang, turn off Silence Unknown Callers and use Test ring in Phone bank.',
        { isError: true },
      );
    }, timeoutMs);
  }
  function softphoneCancelWebrtcDial(msg, opts) {
    opts = opts || {};
    webrtcClearDialWatchdog();
    try {
      if (softphoneSession.relayCall) {
        softphoneSession.relayCall.hangup({ cause: 'NORMAL_CLEARING' }, true);
      }
    } catch (_) {}
    softphoneClearWebrtcSession();
    softphoneSession.stateVerbose = '';
    if (opts.readyToRedial) {
      softphoneForceAbortDial(msg || 'Call canceled.', { isError: !!opts.isError });
      return;
    }
    softphoneSetWrapRequired(!!opts.requireWrap);
    softphoneSetCallState('ended');
    softphoneSetStatus(msg || 'Call canceled.', !!opts.isError);
  }
  function softphoneWebrtcFallbackToCloud(to, msg) {
    webrtcClearDialWatchdog();
    softphoneClearWebrtcSession();
    softphoneSession.webrtc = false;
    var agentReady = normalizeDial(spAgentPhoneCached || (spAgentPhone && spAgentPhone.value) || '');
    // Never place a PSTN-only cloud call for conversation — user hears nothing on Mac or phone.
    if (agentReady && (!spBankNumbers || spBankNumbers.indexOf(agentReady) === -1)) {
      softphoneSetCallState('dialing');
      softphoneSetStatus(
        (msg ? String(msg) + ' ' : '') +
          'Browser audio failed — ringing your mobile (' +
          (formatCallerIdDisplay(agentReady) || agentReady) +
          ') instead. Answer that call to talk to the lead.',
        true,
      );
      // Temporarily dial via agent-first path even if UI mode is cloud_dial.
      var prevMode = spWorkspaceCallMode;
      spWorkspaceCallMode = 'agent_first';
      return startCloudSoftphoneDial(to, 'call', null)
        .catch(function (err) {
          softphoneSetCallState('ready');
          softphoneSetWrapRequired(false);
          softphoneSetStatus((err && err.message) || 'Agent-first dial failed.', true);
        })
        .finally(function () {
          spWorkspaceCallMode = prevMode || 'cloud_dial';
        });
    }
    softphoneForceAbortDial(
      'No audio path: browser mic/speakers did not connect, so the lead was NOT dialed (that would be silent). Fix Settings → pick MacBook mic + speakers (not iPhone Continuity), Run soundcheck, or switch Call routing to Agent first / My device dialer.',
      { isError: true },
    );
    return Promise.resolve();
  }
  function softphoneCallerWebrtcError(fromNum) {
    var from = normalizeDial(fromNum || '');
    if (!from || !spSignalwireNumbers || !spSignalwireNumbers.length) return '';
    var owned = spSignalwireNumbers.some(function (n) { return normalizeDial(n) === from; });
    if (owned) return '';
    return (
      'Caller ID ' +
      from +
      ' is not in your SignalWire project. Tap Change next to “Calling from” and pick a verified number from Workspace → Phone bank.'
    );
  }
  function waitForRelayReady(client, timeoutMs) {
    timeoutMs = timeoutMs || 12000;
    return new Promise(function (resolve, reject) {
      if (!client) return reject(new Error('Relay client missing'));
      if (client.connected === true) return resolve(client);
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error('SignalWire session did not become ready'));
      }, timeoutMs);
      function done(err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(client);
      }
      try {
        client.on('signalwire.ready', function () { done(null); });
        client.on('signalwire.error', function (payload) {
          var msg =
            (payload && (payload.message || payload.error || payload.code)) ||
            'SignalWire connection error';
          done(new Error(String(msg)));
        });
      } catch (e) {
        done(e);
      }
    });
  }
  function webrtcHandleDialStuck() {
    if (softphoneSession.state !== 'dialing' || !softphoneSession.webrtc) return;
    webrtcClearDialWatchdog();
    var to = String(softphoneSession.activeNumber || '').trim();
    if (!softphoneSession.webrtcSkipDeviceRetry && to) {
      softphoneSession.webrtcSkipDeviceRetry = true;
      softphoneDestroyWebrtc();
      softphoneSetCallState('dialing');
      softphoneSetStatus('Still connecting… retrying with default mic and speakers.', true);
      tryWebrtcSoftphone(to, { skipDeviceIds: true }).then(function (ok) {
        if (ok) return;
        softphoneWebrtcFallbackToCloud(
          to,
          'Browser audio failed — placing the call via SignalWire cloud (no sound in this tab). Check caller ID in Workspace → Phone bank.',
        );
      });
      return;
    }
    if (!softphoneSession.webrtcCloudFallback && to) {
      softphoneSession.webrtcCloudFallback = true;
      softphoneDestroyWebrtc();
      softphoneWebrtcFallbackToCloud(
        to,
        'Browser audio timed out — placing the call via SignalWire cloud (no sound in this tab). Verify caller ID in Workspace → Phone bank.',
      );
      return;
    }
    softphoneCancelWebrtcDial(
      'Call setup timed out. Check Workspace → Phone bank (caller ID must be a SignalWire number), allow mic in Settings, then try again.',
      { readyToRedial: true, isError: true },
    );
  }
  function webrtcStartDialWatchdog(opts) {
    opts = opts || {};
    var phase = opts.phase || 1;
    webrtcClearDialWatchdog();
    var warnMs = phase === 2 ? 12000 : 15000;
    var stopMs = phase === 2 ? 25000 : 30000;
    softphoneSession.webrtcDialWatchdog = setTimeout(function () {
      if (softphoneSession.state !== 'dialing' || !softphoneSession.webrtc) return;
      softphoneSetStatus(
        phase === 2
          ? 'Still connecting on retry… will switch to cloud dial if this continues.'
          : 'Still connecting. Check mic in Settings and that “Calling from” is a SignalWire number. Retrying with default audio soon.',
        true,
      );
    }, warnMs);
    softphoneSession.webrtcDialHardStop = setTimeout(function () {
      webrtcHandleDialStuck();
    }, stopMs);
  }
  function softphoneRelayMicIdForDial(skipDeviceIds) {
    if (skipDeviceIds || !spPreferredMicId) return Promise.resolve('');
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      return Promise.resolve(spPreferredMicId);
    }
    return navigator.mediaDevices
      .enumerateDevices()
      .then(function (devices) {
        var mics = (devices || []).filter(function (d) { return d && d.kind === 'audioinput'; });
        var found = mics.some(function (d) { return d.deviceId === spPreferredMicId; });
        if (!found) {
          spPreferredMicId = pickBestAudioDevice(mics, 'audioinput', '');
          saveSoftphoneAudioPrefs();
          syncSoftphoneAudioSelectValues();
          return spPreferredMicId || '';
        }
        return spPreferredMicId;
      })
      .catch(function () {
        return spPreferredMicId || '';
      });
  }
  function webrtcAttachCallHandlers(call) {
    if (!call) return;
    try {
      if (call.errors$ && typeof call.errors$.subscribe === 'function') {
        call.errors$.subscribe(function (err) {
          console.error('[Softphone] WebRTC call error:', err);
          if (softphoneSession.state !== 'dialing' && softphoneSession.state !== 'in_call') return;
          var detail = (err && (err.message || err.code || err.error)) || 'unknown error';
          softphoneSetStatus('WebRTC error: ' + detail + '. Check browser console or try default mic in Settings.', true);
        });
      }
    } catch (_) {}
  }
  function softphoneMicBlockedMessage(err) {
    var name = err && err.name ? String(err.name) : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone blocked. On Mac: System Settings → Privacy & Security → Microphone → turn on your browser, then tap Allow mic & refresh devices.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone found. Pair your Bluetooth headset or check Mac Sound → Input.';
    }
    return (err && err.message) || 'Could not access microphone.';
  }

  function loadSoftphoneAudioPrefs() {
    try {
      var raw = localStorage.getItem(SOFTPHONE_AUDIO_PREFS_KEY);
      if (!raw) return { micId: '', speakerId: '' };
      var parsed = JSON.parse(raw);
      return {
        micId: String((parsed && parsed.micId) || '').trim(),
        speakerId: String((parsed && parsed.speakerId) || '').trim(),
      };
    } catch (_) {
      return { micId: '', speakerId: '' };
    }
  }

  function saveSoftphoneAudioPrefs() {
    try {
      localStorage.setItem(
        SOFTPHONE_AUDIO_PREFS_KEY,
        JSON.stringify({
          micId: String(spPreferredMicId || '').trim(),
          speakerId: String(spPreferredSpeakerId || '').trim(),
        }),
      );
    } catch (_) {}
  }

  function audioDeviceScore(label) {
    var l = String(label || '').toLowerCase();
    var score = 0;
    if (/bluetooth|airpod|headset|headphone|beats|bose|wh-|jabra|plantronics|poly|sony|skullcandy|buds/.test(l)) {
      score += 60;
    }
    if (/external|usb|wireless/.test(l)) score += 15;
    if (/macbook|built-in|internal|default|display/.test(l)) score -= 8;
    // Virtual cams / Continuity mics are terrible softphone endpoints.
    if (/camo|virtual|iphone|continuity|screen|loopback|blackhole|zoom|teams/.test(l)) score -= 80;
    if (/microphone|mic\b/.test(l)) score -= 40;
    return score;
  }

  function softphoneLabelLooksLikeBadSpeaker(label) {
    var l = String(label || '').toLowerCase();
    return /camo|virtual|iphone|continuity|microphone|mic\b|loopback|blackhole/.test(l);
  }

  function softphoneSanitizeAudioDevicePrefs(mics, speakers) {
    var mic = (mics || []).find(function (d) { return d.deviceId === spPreferredMicId; });
    var spk = (speakers || []).find(function (d) { return d.deviceId === spPreferredSpeakerId; });
    var changed = false;
    if (spPreferredSpeakerId && (!spk || softphoneLabelLooksLikeBadSpeaker(spk.label))) {
      spPreferredSpeakerId = pickBestAudioDevice(speakers, 'audiooutput', '');
      changed = true;
    }
    if (spPreferredMicId && mic && /camo|virtual|loopback|blackhole|iphone|continuity/.test(String(mic.label || '').toLowerCase())) {
      spPreferredMicId = pickBestAudioDevice(mics, 'audioinput', '');
      changed = true;
    }
    if (changed) {
      saveSoftphoneAudioPrefs();
      syncSoftphoneAudioSelectValues();
    }
  }

  function withSoftphoneTimeout(promise, ms, label) {
    var timeoutMs = typeof ms === 'number' && ms > 0 ? ms : 12000;
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        reject(new Error((label || 'Softphone step') + ' timed out after ' + Math.round(timeoutMs / 1000) + 's'));
      }, timeoutMs);
      Promise.resolve(promise).then(
        function (v) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(v);
        },
        function (err) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  function pickBestAudioDevice(devices, kind, savedId) {
    var list = (devices || []).filter(function (d) {
      return d && d.kind === kind && String(d.deviceId || '').trim();
    });
    if (!list.length) return '';
    if (savedId && list.some(function (d) { return d.deviceId === savedId; })) return savedId;
    var best = list.slice().sort(function (a, b) {
      return audioDeviceScore(b.label) - audioDeviceScore(a.label);
    })[0];
    return best ? String(best.deviceId).trim() : '';
  }

  function syncSoftphoneAudioSelectValues() {
    if (spMicSelect) spMicSelect.value = String(spPreferredMicId || '');
    if (spSpeakerSelect) spSpeakerSelect.value = String(spPreferredSpeakerId || '');
  }

  function populateSoftphoneAudioSelects(mics, speakers) {
    if (spMicSelect) {
      var micVal = String(spPreferredMicId || '');
      spMicSelect.innerHTML = '<option value="">Default microphone</option>';
      (mics || []).forEach(function (d) {
        var opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || 'Microphone';
        spMicSelect.appendChild(opt);
      });
      spMicSelect.value = micVal;
    }
    if (spSpeakerSelect) {
      var spVal = String(spPreferredSpeakerId || '');
      spSpeakerSelect.innerHTML = '<option value="">Default speakers</option>';
      (speakers || []).forEach(function (d) {
        var opt = document.createElement('option');
        opt.value = d.deviceId;
        opt.textContent = d.label || 'Speakers';
        spSpeakerSelect.appendChild(opt);
      });
      spSpeakerSelect.value = spVal;
    }
  }

  function softphoneAudioDeviceSummary(mics, speakers) {
    var mic = (mics || []).find(function (d) { return d.deviceId === spPreferredMicId; });
    var spk = (speakers || []).find(function (d) { return d.deviceId === spPreferredSpeakerId; });
    var micLabel = mic && mic.label ? mic.label : (spPreferredMicId ? 'Selected mic' : 'Default mic');
    var spkLabel = spk && spk.label ? spk.label : (spPreferredSpeakerId ? 'Selected output' : 'Default output');
    return { micLabel: micLabel, spkLabel: spkLabel };
  }

  function refreshSoftphoneAudioDevices(opts) {
    opts = opts || {};
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') {
      return Promise.reject(new Error('This browser does not support audio device selection.'));
    }
    var prefs = loadSoftphoneAudioPrefs();
    var ensurePerm = opts.requestPermission ? ensureSoftphoneMicPermission() : Promise.resolve();
    return ensurePerm
      .then(function () {
        return navigator.mediaDevices.enumerateDevices();
      })
      .then(function (devices) {
        var mics = (devices || []).filter(function (d) { return d && d.kind === 'audioinput'; });
        var speakers = (devices || []).filter(function (d) { return d && d.kind === 'audiooutput'; });
        spPreferredMicId = pickBestAudioDevice(mics, 'audioinput', prefs.micId || spPreferredMicId);
        spPreferredSpeakerId = pickBestAudioDevice(speakers, 'audiooutput', prefs.speakerId || spPreferredSpeakerId);
        softphoneSanitizeAudioDevicePrefs(mics, speakers);
        populateSoftphoneAudioSelects(mics, speakers);
        saveSoftphoneAudioPrefs();
        return { mics: mics, speakers: speakers };
      });
  }

  function ensureSoftphoneMicPermission() {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return Promise.reject(new Error('This browser does not support in-tab microphone access.'));
    }
    function micConstraints(useExact) {
      if (!spPreferredMicId) {
        return { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
      }
      return {
        audio: {
          deviceId: useExact ? { exact: spPreferredMicId } : { ideal: spPreferredMicId },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      };
    }
    function releaseStream(stream) {
      if (spLocalAudio && stream) {
        try {
          spLocalAudio.srcObject = stream;
          spLocalAudio.muted = true;
        } catch (_) {}
      }
      if (stream && stream.getTracks) {
        stream.getTracks().forEach(function (track) {
          try { track.stop(); } catch (_) {}
        });
      }
      if (spLocalAudio) {
        try { spLocalAudio.srcObject = null; } catch (_) {}
      }
    }
    return navigator.mediaDevices.getUserMedia(micConstraints(true)).then(function (stream) {
      releaseStream(stream);
      return true;
    }).catch(function (err) {
      if (!spPreferredMicId) throw err;
      var retryable =
        err &&
        (err.name === 'OverconstrainedError' ||
          err.name === 'NotFoundError' ||
          err.name === 'DevicesNotFoundError');
      if (!retryable) throw err;
      return navigator.mediaDevices.getUserMedia(micConstraints(false)).then(function (stream) {
        releaseStream(stream);
        return true;
      }).catch(function () {
        spPreferredMicId = '';
        saveSoftphoneAudioPrefs();
        syncSoftphoneAudioSelectValues();
        return navigator.mediaDevices.getUserMedia(micConstraints(false)).then(function (stream) {
          releaseStream(stream);
          return true;
        });
      });
    });
  }

  function attachSoftphoneRemoteStream() {
    if (!spRemoteAudio || !softphoneSession.relayCall) return false;
    try {
      var call = softphoneSession.relayCall;
      var stream =
        call.remoteStream ||
        call.remoteMediaStream ||
        (typeof call.getRemoteStream === 'function' ? call.getRemoteStream() : null);
      if (stream) {
        spRemoteAudio.srcObject = stream;
        return true;
      }
    } catch (_) {}
    return false;
  }

  function showSoftphoneEnableAudioBtn(show, msg) {
    if (spEnableAudioBtn) spEnableAudioBtn.classList.toggle('hidden', !show);
    if (show && msg) softphoneSetStatus(msg, true);
  }

  function updateSoftphoneCallAudioModeLine() {
    if (!spCallAudioMode) return;
    var inCall = softphoneSession.state === 'dialing' || softphoneSession.state === 'in_call';
    if (!inCall) {
      spCallAudioMode.classList.add('hidden');
      spCallAudioMode.textContent = '';
      return;
    }
    spCallAudioMode.classList.remove('hidden');
    if (softphoneSession.webrtc) {
      spCallAudioMode.textContent = 'Audio path: browser WebRTC → your selected headset.';
      spCallAudioMode.classList.remove('text-amber-700', 'dark:text-amber-300');
      spCallAudioMode.classList.add('text-emerald-700', 'dark:text-emerald-300');
    } else if (softphoneSession.isCloudPstn) {
      spCallAudioMode.textContent =
        'Audio path: cloud PSTN only — no sound in this tab. Set SIGNALWIRE_SPACE_URL on the server or wait for WebRTC to connect.';
      spCallAudioMode.classList.remove('text-emerald-700', 'dark:text-emerald-300');
      spCallAudioMode.classList.add('text-amber-700', 'dark:text-amber-300');
    } else {
      spCallAudioMode.textContent = '';
      spCallAudioMode.classList.add('hidden');
    }
  }

  function clearSoftphoneRemoteAudioWatchdog() {
    if (softphoneSession.remoteAudioWatchdog) {
      clearInterval(softphoneSession.remoteAudioWatchdog);
      softphoneSession.remoteAudioWatchdog = null;
    }
  }

  function primeSoftphoneAudioPlayback() {
    if (!spRemoteAudio || typeof spRemoteAudio.play !== 'function') return Promise.resolve(false);
    spRemoteAudio.muted = true;
    return spRemoteAudio
      .play()
      .then(function () {
        try {
          spRemoteAudio.pause();
          spRemoteAudio.currentTime = 0;
        } catch (_) {}
        spRemoteAudio.muted = false;
        softphoneSession.audioPrimed = true;
        return true;
      })
      .catch(function () {
        softphoneSession.audioPrimed = false;
        return false;
      });
  }

  function playSoftphoneRemoteAudio() {
    attachSoftphoneRemoteStream();
    if (!spRemoteAudio || typeof spRemoteAudio.play !== 'function') return Promise.resolve(false);
    spRemoteAudio.volume = 1;
    spRemoteAudio.muted = false;
    var chain = Promise.resolve();
    if (softphoneSession.relayCall && spPreferredSpeakerId && typeof softphoneSession.relayCall.setAudioOutDevice === 'function') {
      chain = Promise.resolve(softphoneSession.relayCall.setAudioOutDevice(spPreferredSpeakerId)).catch(function () {});
    }
    return chain
      .then(function () {
        return applySoftphoneAudioOutput(true);
      })
      .then(function () {
        return spRemoteAudio.play().then(function () {
          showSoftphoneEnableAudioBtn(false);
          return true;
        });
      })
      .catch(function () {
        showSoftphoneEnableAudioBtn(
          true,
          'Browser blocked call audio. Tap “Enable call audio” in the on-call panel.',
        );
        return false;
      });
  }

  function applySoftphoneAudioToActiveCall() {
    applySoftphoneMicToActiveCall();
    return playSoftphoneRemoteAudio();
  }

  function startSoftphoneRemoteAudioWatchdog() {
    clearSoftphoneRemoteAudioWatchdog();
    var attempts = 0;
    softphoneSession.remoteAudioWatchdog = setInterval(function () {
      if (softphoneSession.state !== 'in_call' || !softphoneSession.webrtc) {
        clearSoftphoneRemoteAudioWatchdog();
        return;
      }
      attempts += 1;
      applySoftphoneAudioToActiveCall().then(function (playing) {
        if (playing || attempts >= 30) clearSoftphoneRemoteAudioWatchdog();
      });
    }, 500);
  }

  function applySoftphoneAudioOutput(force) {
    if (!spRemoteAudio || typeof spRemoteAudio.setSinkId !== 'function') return Promise.resolve();
    var sinkId = String(spPreferredSpeakerId || '').trim();
    if (!sinkId && !force) return Promise.resolve();
    if (!sinkId) return Promise.resolve();
    return spRemoteAudio.setSinkId(sinkId).catch(function (err) {
      console.warn('[Softphone] setSinkId failed:', err);
    });
  }

  function applySoftphoneMicToActiveCall() {
    if (!softphoneSession.relayCall || !spPreferredMicId) return;
    try {
      if (typeof softphoneSession.relayCall.setAudioInDevice === 'function') {
        softphoneSession.relayCall.setAudioInDevice(spPreferredMicId);
        return;
      }
      if (typeof softphoneSession.relayCall.switchMicrophone === 'function') {
        softphoneSession.relayCall.switchMicrophone(spPreferredMicId);
      }
    } catch (_) {}
  }

  function setSoftphoneMicStatus(msg, isError) {
    if (!spMicStatus) return;
    spMicStatus.textContent = msg || '';
    spMicStatus.classList.toggle('text-rose-600', !!isError);
    spMicStatus.classList.toggle('dark:text-rose-400', !!isError);
    spMicStatus.classList.toggle('text-emerald-700', !!msg && !isError);
    spMicStatus.classList.toggle('dark:text-emerald-300', !!msg && !isError);
  }

  function setSoftphoneMicLevelUi(level, label) {
    var pct = Math.max(0, Math.min(100, Math.round((Number(level) || 0) * 100)));
    if (spMicLevelFill) spMicLevelFill.style.width = pct + '%';
    if (spMicLevelLabel && label != null) spMicLevelLabel.textContent = label;
  }

  function stopSoftphoneSoundcheck(opts) {
    opts = opts || {};
    softphoneSoundcheckState.cancel = true;
    if (softphoneSoundcheckState.raf) {
      cancelAnimationFrame(softphoneSoundcheckState.raf);
      softphoneSoundcheckState.raf = null;
    }
    if (softphoneSoundcheckState.stream && softphoneSoundcheckState.stream.getTracks) {
      softphoneSoundcheckState.stream.getTracks().forEach(function (track) {
        try { track.stop(); } catch (_) {}
      });
    }
    softphoneSoundcheckState.stream = null;
    if (softphoneSoundcheckState.audioCtx) {
      try { softphoneSoundcheckState.audioCtx.close(); } catch (_) {}
      softphoneSoundcheckState.audioCtx = null;
    }
    if (spSoundcheckAudio) {
      try {
        spSoundcheckAudio.pause();
        spSoundcheckAudio.srcObject = null;
      } catch (_) {}
    }
    if (opts.hideMeter !== false && spMicLevelWrap) spMicLevelWrap.classList.add('hidden');
    if (opts.hideMeter !== false) setSoftphoneMicLevelUi(0, 'Waiting…');
    softphoneSoundcheckState.active = false;
  }

  function softphoneSoundcheckMicConstraints() {
    // Prefer exact device when set. Keep AGC on; skip heavy noise suppression so the meter moves.
    var base = {
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
    };
    if (!spPreferredMicId) {
      return { audio: base };
    }
    return {
      audio: Object.assign({}, base, {
        deviceId: { exact: spPreferredMicId },
      }),
    };
  }

  function playSoftphoneSpeakerTestTone(sinkId) {
    return new Promise(function (resolve, reject) {
      if (softphoneSoundcheckState.cancel) {
        resolve({ skipped: true });
        return;
      }
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        reject(new Error('Web Audio is not supported in this browser.'));
        return;
      }
      if (!spSoundcheckAudio) {
        reject(new Error('Soundcheck audio is unavailable.'));
        return;
      }
      var ctx = new AudioCtx();
      softphoneSoundcheckState.audioCtx = ctx;
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      var dest = ctx.createMediaStreamDestination();
      gain.gain.value = 0.22;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, ctx.currentTime);
      osc.frequency.setValueAtTime(554.37, ctx.currentTime + 0.35);
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.7);
      osc.connect(gain);
      gain.connect(dest);
      spSoundcheckAudio.srcObject = dest.stream;
      spSoundcheckAudio.volume = 1;
      spSoundcheckAudio.muted = false;
      var route = Promise.resolve();
      if (sinkId && typeof spSoundcheckAudio.setSinkId === 'function') {
        route = spSoundcheckAudio.setSinkId(sinkId);
      }
      route
        .then(function () {
          if (softphoneSoundcheckState.cancel) {
            resolve({ skipped: true });
            return;
          }
          return spSoundcheckAudio.play();
        })
        .then(function () {
          if (softphoneSoundcheckState.cancel) {
            resolve({ skipped: true });
            return;
          }
          osc.start(ctx.currentTime);
          osc.stop(ctx.currentTime + 1.05);
          setTimeout(function () {
            try {
              spSoundcheckAudio.pause();
              spSoundcheckAudio.srcObject = null;
            } catch (_) {}
            try { ctx.close(); } catch (_) {}
            if (softphoneSoundcheckState.audioCtx === ctx) softphoneSoundcheckState.audioCtx = null;
            resolve({ played: true, sinkRouted: !!sinkId });
          }, 1150);
        })
        .catch(reject);
    });
  }

  function runSoftphoneMicLevelTest(durationMs) {
    durationMs = Math.max(2500, parseInt(durationMs, 10) || 4500);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return Promise.reject(new Error('This browser does not support microphone access.'));
    }
    if (spMicLevelWrap) spMicLevelWrap.classList.remove('hidden');
    setSoftphoneMicLevelUi(0, 'Listening…');
    function openMicStream() {
      return navigator.mediaDevices.getUserMedia(softphoneSoundcheckMicConstraints()).catch(function (err) {
        // exact deviceId can fail if the device list refreshed — fall back to default mic.
        if (spPreferredMicId) {
          return navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true },
          });
        }
        throw err;
      });
    }
    return openMicStream().then(function (stream) {
      if (softphoneSoundcheckState.cancel) {
        stream.getTracks().forEach(function (track) {
          try { track.stop(); } catch (_) {}
        });
        return { maxLevel: 0, heard: false, cancelled: true };
      }
      softphoneSoundcheckState.stream = stream;
      var liveTrack = stream.getAudioTracks()[0];
      if (liveTrack && liveTrack.enabled === false) {
        try { liveTrack.enabled = true; } catch (_) {}
      }
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      var ctx = new AudioCtx();
      softphoneSoundcheckState.audioCtx = ctx;
      var resumeP =
        ctx.state === 'suspended' && typeof ctx.resume === 'function'
          ? ctx.resume().catch(function () {})
          : Promise.resolve();
      return resumeP.then(function () {
        var src = ctx.createMediaStreamSource(stream);
        var analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.2;
        src.connect(analyser);
        var data = new Uint8Array(analyser.fftSize);
        var maxLevel = 0;
        var started = Date.now();
        return new Promise(function (resolve) {
          function tick() {
            if (softphoneSoundcheckState.cancel) {
              stream.getTracks().forEach(function (track) {
                try { track.stop(); } catch (_) {}
              });
              try { ctx.close(); } catch (_) {}
              resolve({ maxLevel: maxLevel, heard: maxLevel > 0.035, cancelled: true });
              return;
            }
            // Time-domain peak — more reliable than averaged FFT bins for speech.
            analyser.getByteTimeDomainData(data);
            var peak = 0;
            for (var i = 0; i < data.length; i++) {
              var amp = Math.abs(data[i] - 128) / 128;
              if (amp > peak) peak = amp;
            }
            var level = peak;
            if (level > maxLevel) maxLevel = level;
            var label = level > 0.45 ? 'Strong' : level > 0.12 ? 'Good' : level > 0.035 ? 'Quiet' : 'Silent';
            setSoftphoneMicLevelUi(level, label);
            if (Date.now() - started < durationMs) {
              softphoneSoundcheckState.raf = requestAnimationFrame(tick);
              return;
            }
            stream.getTracks().forEach(function (track) {
              try { track.stop(); } catch (_) {}
            });
            softphoneSoundcheckState.stream = null;
            try { ctx.close(); } catch (_) {}
            if (softphoneSoundcheckState.audioCtx === ctx) softphoneSoundcheckState.audioCtx = null;
            resolve({ maxLevel: maxLevel, heard: maxLevel > 0.035 });
          }
          tick();
        });
      });
    });
  }

  function runSoftphoneSoundcheck() {
    if (softphoneSoundcheckState.active) {
      stopSoftphoneSoundcheck();
      return Promise.resolve();
    }
    if (!spSoundcheckBtn) return Promise.resolve();
    softphoneSoundcheckState.active = true;
    softphoneSoundcheckState.cancel = false;
    var original = spSoundcheckBtn.textContent;
    spSoundcheckBtn.disabled = true;
    if (spTestMicBtn) spTestMicBtn.disabled = true;
    spSoundcheckBtn.textContent = 'Running…';
    setSoftphoneMicStatus('Step 1/3 — refreshing devices…', false);

    return refreshSoftphoneAudioDevices({ requestPermission: true })
      .then(function (result) {
        if (softphoneSoundcheckState.cancel) return null;
        var summary = softphoneAudioDeviceSummary(result.mics, result.speakers);
        setSoftphoneMicStatus('Step 2/3 — playing test tone in ' + summary.spkLabel + '…', false);
        softphoneSetStatus('Soundcheck: listen for three beeps in your headset or speakers.');
        return playSoftphoneSpeakerTestTone(spPreferredSpeakerId).then(function (toneResult) {
          return { summary: summary, toneResult: toneResult || {} };
        });
      })
      .then(function (payload) {
        if (!payload || softphoneSoundcheckState.cancel) return null;
        setSoftphoneMicStatus('Step 3/3 — speak now. Checking mic on ' + payload.summary.micLabel + '…', false);
        softphoneSetStatus('Soundcheck: say “testing one two three” while the mic meter moves.');
        return runSoftphoneMicLevelTest(4000).then(function (micResult) {
          return { summary: payload.summary, toneResult: payload.toneResult, micResult: micResult || {} };
        });
      })
      .then(function (payload) {
        if (!payload || softphoneSoundcheckState.cancel) return;
        var heardMic = !!payload.micResult.heard;
        var sinkNote =
          payload.toneResult && payload.toneResult.sinkRouted
            ? 'Tone routed to ' + payload.summary.spkLabel + '.'
            : 'Tone played on default output (this browser may not route to a specific headset).';
        var micNote = heardMic
          ? 'Mic is picking up sound on ' + payload.summary.micLabel + '.'
          : 'No mic input detected on ' +
            payload.summary.micLabel +
            '. Check Mac System Settings → Sound → Input, or pick a different mic above.';
        var webrtcNote = spRelayWebrtc
          ? ' WebRTC is ready — place a call to use this headset in-browser.'
          : ' Note: in-tab call audio still needs WebRTC on the server (SIGNALWIRE_SPACE_URL). Soundcheck only verifies your browser + headset.';
        setSoftphoneMicStatus(sinkNote + ' ' + micNote, !heardMic);
        softphoneSetStatus(
          (heardMic ? 'Soundcheck passed.' : 'Soundcheck finished with mic warnings.') + webrtcNote,
          !heardMic,
        );
      })
      .catch(function (err) {
        var msg = softphoneMicBlockedMessage(err);
        setSoftphoneMicStatus(msg, true);
        softphoneSetStatus(msg, true);
      })
      .finally(function () {
        stopSoftphoneSoundcheck({ hideMeter: false });
        spSoundcheckBtn.disabled = false;
        if (spTestMicBtn) spTestMicBtn.disabled = false;
        spSoundcheckBtn.textContent = original;
      });
  }

  function runSoftphoneMicSpeakerTest() {
    if (!spTestMicBtn) return Promise.resolve();
    var original = spTestMicBtn.textContent;
    spTestMicBtn.disabled = true;
    spTestMicBtn.textContent = 'Refreshing…';
    setSoftphoneMicStatus('Requesting microphone access…', false);
    return refreshSoftphoneAudioDevices({ requestPermission: true })
      .then(function (result) {
        var summary = softphoneAudioDeviceSummary(result.mics, result.speakers);
        var btHint = /bluetooth|airpod|headset|headphone|buds/i.test(summary.micLabel + summary.spkLabel)
          ? ' Bluetooth headset detected.'
          : '';
        setSoftphoneMicStatus('Mic: ' + summary.micLabel + ' · Hear: ' + summary.spkLabel + btHint + ' Tap Run soundcheck to play a test tone.', false);
        softphoneSetStatus('Audio devices ready. Place a call — voice routes through your selected mic and speakers.');
        return applySoftphoneAudioOutput(true);
      })
      .catch(function (err) {
        var msg = softphoneMicBlockedMessage(err);
        setSoftphoneMicStatus(msg, true);
        softphoneSetStatus(msg, true);
      })
      .finally(function () {
        spTestMicBtn.disabled = false;
        spTestMicBtn.textContent = original;
      });
  }

  function webrtcOnNotification(notification) {
    if (!notification || !notification.call) return;
    var c = notification.call;
    var st = String(c.state || '').toLowerCase();
    softphoneSession.stateVerbose = st || '';
    if (st === 'ringing' || st === 'trying' || st === 'requesting' || st === 'early' || st === 'answering' || st === 'new') {
      softphoneSetCallState('dialing');
    } else if (st === 'active') {
      webrtcClearDialWatchdog();
      if (!softphoneSession.startedAtMs) softphoneSession.startedAtMs = Date.now();
      softphoneSetCallState('in_call');
      applySoftphoneAudioToActiveCall();
      startSoftphoneRemoteAudioWatchdog();
      softphoneSetStatus('In call (WebRTC). Using your selected mic and speakers/headset.');
    } else if (st === 'held') {
      softphoneSession.hold = true;
      softphoneSetCallState('in_call');
      softphoneSetStatus('On hold (WebRTC).');
    } else if (
      st === 'failed' ||
      st === 'rejected' ||
      st === 'busy' ||
      st === 'no-answer' ||
      st === 'cancel' ||
      st === 'decline' ||
      st === 'error' ||
      st === 'canceled' ||
      st === 'unanswered' ||
      st === 'congestion'
    ) {
      webrtcClearDialWatchdog();
      softphoneClearWebrtcSession();
      softphoneSession.stateVerbose = '';
      if (!softphoneSession.wasInCall) {
        softphoneSetWrapRequired(false);
        softphoneSetCallState('ready');
        softphoneSetStatus(
          'Call did not connect (WebRTC: ' +
            (st || 'error') +
            '). Check caller ID in Workspace → Phone bank and mic in Settings.',
          true,
        );
        return;
      }
      softphoneSetWrapRequired(false);
      softphoneSetCallState('ready');
      softphoneSetStatus(
        'Call ended (WebRTC: ' + (st || 'error') + '). Quick log is optional — or dial again.',
      );
    } else if (st === 'hangup' || st === 'destroy' || st === 'purge') {
      webrtcClearDialWatchdog();
      softphoneClearWebrtcSession();
      softphoneSession.stateVerbose = '';
      softphoneSession.callSid = '';
      softphoneStopPolling();
      softphoneSetWrapRequired(false);
      softphoneSetCallState('ready');
      softphoneSetStatus('Call ended. Quick log is optional below — or dial again.');
    }
  }
  function normalizeDial(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var v = s.replace(/[^\d+]/g, '');
    if (!v) return '';
    if (v.charAt(0) !== '+' && v.length === 10) return '+1' + v;
    if (v.charAt(0) !== '+') return '+' + v;
    return v;
  }

  function formatCallerIdDisplay(raw) {
    var n = normalizeDial(raw);
    if (!n) return '—';
    var d = n.replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') {
      return (
        '+' +
        d.charAt(0) +
        ' (' +
        d.slice(1, 4) +
        ') ' +
        d.slice(4, 7) +
        '-' +
        d.slice(7)
      );
    }
    if (d.length === 10) {
      return '+1 (' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
    }
    return n;
  }

  function formatCallerIdCompact(raw) {
    var n = normalizeDial(raw);
    if (!n) return '—';
    var d = n.replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') {
      return '+' + d.charAt(0) + ' ' + d.slice(1, 4) + '-' + d.slice(4, 7) + '-' + d.slice(7);
    }
    if (d.length === 10) {
      return '+1 ' + d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    }
    return n;
  }

  function softphoneRedialTargetNumber() {
    return normalizeDial(softphoneSession.activeNumber || (spTo ? spTo.value : ''));
  }

  function softphoneCanRedialNow() {
    var to = softphoneRedialTargetNumber();
    if (!to) return false;
    if (softphoneSession.state === 'in_call' || softphoneSession.state === 'dialing') return false;
    return !!(softphoneSession.wrapRequired || softphoneSession.state === 'ended');
  }

  function updateSoftphoneRedialUi() {
    var show = softphoneCanRedialNow();
    if (spRedial) {
      spRedial.classList.toggle('hidden', !show);
      spRedial.disabled = !softphoneRedialTargetNumber();
    }
  }

  function softphonePrepareForRedial() {
    softphoneSession.callSid = '';
    softphoneSession.hangupInFlight = false;
    softphoneStopPolling();
    softphoneClearWebrtcSession();
    softphoneResetRecordingState();
    softphoneSession.isCloudPstn = false;
    softphoneSession.wasInCall = false;
    softphoneSession.stateVerbose = '';
    softphoneSession.startedAtMs = 0;
    softphoneSetWrapRequired(false);
    softphoneSetCallState('ready');
    softphoneSetTimerSeconds(0);
    updateSoftphoneRedialUi();
  }

  function softphoneRedialSameNumber() {
    var to = softphoneRedialTargetNumber();
    if (!to) {
      softphoneSetStatus('No number to redial.', true);
      return;
    }
    if (softphoneSession.state === 'in_call' || softphoneSession.state === 'dialing') {
      softphoneSetStatus('End the current call before redialing.', true);
      return;
    }
    if (spTo) spTo.value = to;
    softphoneSession.activeNumber = to;
    softphonePrepareForRedial();
    softphoneSetStatus('Redialing ' + formatCallerIdDisplay(to) + '…', false);
    runSoftphoneAction('call');
  }

  var SOFTPHONE_FOCUS_QUEUE_CACHE_KEY = 'adhello_focus_call_queue';

  function phoneDigits10(raw) {
    var d = String(normalizeDial(raw) || raw || '').replace(/\D/g, '');
    if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
    return d.length >= 10 ? d.slice(-10) : d;
  }

  function phonesMatchLoose(a, b) {
    var da = phoneDigits10(a);
    var db = phoneDigits10(b);
    return !!(da && db && da === db);
  }

  /** Set only while hydrating a contact list so each entry doesn't re-parse the cache / rescan rows. */
  var spContactLookupMemo = null;

  function readFocusCallQueueCache() {
    if (spContactLookupMemo && spContactLookupMemo.queue) return spContactLookupMemo.queue;
    if (typeof window.__getFocusCallQueueLeads === 'function') {
      var live = window.__getFocusCallQueueLeads() || [];
      if (live.length) return live;
    }
    try {
      var raw = sessionStorage.getItem(SOFTPHONE_FOCUS_QUEUE_CACHE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeFocusCallQueueCache(items) {
    try {
      sessionStorage.setItem(SOFTPHONE_FOCUS_QUEUE_CACHE_KEY, JSON.stringify(Array.isArray(items) ? items : []));
    } catch (_) {}
  }

  function normalizeFocusQueueContact(item) {
    if (!item) return null;
    var phone = String(item.phone || item.number || '').trim();
    if (!softphoneQueuePhoneValid(phone)) return null;
    return {
      key: normalizeFocusQueueKey(item.key || item.leadKey || ''),
      title: String(item.title || 'Lead').trim(),
      phone: normalizeDial(phone) || phone,
      city: String(item.city || '').trim(),
      state: String(item.state || '').trim(),
      pipelineLabel: String(item.pipelineLabel || '').trim(),
    };
  }

  function paintSoftphoneContactRows(host, items, fillClass, callClass) {
    if (!host) return;
    host.innerHTML = '';
    if (!items || !items.length) {
      host.innerHTML =
        '<p class="text-xs text-slate-500">No callable focus contacts right now. Open Money mode or add phone numbers to your pipeline leads.</p>';
      return;
    }
    var queueItems = items.map(function (item, idx) {
      return {
        number: item.phone,
        title: item.title,
        leadKey: item.key,
        queueIndex: idx,
        metaLine: [].concat(
          item.city || item.state ? [[item.city, item.state].filter(Boolean).join(', ')] : [],
          item.pipelineLabel ? [item.pipelineLabel] : [],
        ).join(' · '),
      };
    });
    hydrateSoftphoneContactTitles(queueItems, function (enriched) {
      if (!host) return;
      host.innerHTML = '';
      enriched.forEach(function (item, idx) {
        var source = items[idx];
        var metaLine = '';
        if (source) {
          var parts = [];
          if (source.city || source.state) {
            parts.push([source.city, source.state].filter(Boolean).join(', '));
          }
          if (source.pipelineLabel) parts.push(source.pipelineLabel);
          metaLine = parts.join(' · ');
        }
        host.appendChild(
          buildSoftphoneContactListRow(item, fillClass, callClass, metaLine, idx),
        );
      });
    });
  }

  function setSoftphoneFocusDialQueue(items) {
    softphoneSession.focusDialQueue = (items || [])
      .map(normalizeFocusQueueContact)
      .filter(Boolean);
    if (softphoneSession.focusDialIndex >= softphoneSession.focusDialQueue.length) {
      softphoneSession.focusDialIndex = 0;
    }
    updateSoftphoneLeadNavUi();
  }

  function updateSoftphoneLeadNavUi() {
    var q = softphoneSession.focusDialQueue || [];
    var show = q.length > 1;
    if (spLeadNav) spLeadNav.classList.toggle('hidden', !show);
    if (!show) return;
    var idx = Math.max(0, Math.min(q.length - 1, softphoneSession.focusDialIndex || 0));
    softphoneSession.focusDialIndex = idx;
    var item = q[idx];
    if (spLeadNavLabel && item) {
      spLeadNavLabel.textContent =
        'Lead ' + (idx + 1) + ' of ' + q.length + ' · ' + String(item.title || 'Contact');
      spLeadNavLabel.title = String(item.title || '') + (item.phone ? ' · ' + item.phone : '');
    }
    var inActiveCall = softphoneSession.state === 'dialing' || softphoneSession.state === 'in_call';
    if (spPrevLeadBtn) spPrevLeadBtn.disabled = idx <= 0 || inActiveCall;
    if (spNextLeadBtn) spNextLeadBtn.disabled = idx >= q.length - 1 || inActiveCall;
  }

  function softphoneClearWrapForLeadAdvance() {
    if (!softphoneSession.wrapRequired) return;
    softphoneSetWrapRequired(false);
    if (softphoneSession.state === 'ended') {
      softphoneSetCallState('ready');
      softphoneSetTimerSeconds(0);
      softphoneSession.stateVerbose = '';
    }
  }

  function softphoneSetFocusDialIndexFromBtn(btn) {
    if (!btn) return;
    var rawIdx = btn.getAttribute('data-queue-index');
    if (rawIdx !== null && rawIdx !== '') {
      var parsed = parseInt(rawIdx, 10);
      if (!isNaN(parsed)) {
        softphoneSession.focusDialIndex = parsed;
        updateSoftphoneLeadNavUi();
        return;
      }
    }
    var key = String(btn.getAttribute('data-lead-key') || '').trim();
    var num = normalizeDial(btn.getAttribute('data-number') || '');
    var q = softphoneSession.focusDialQueue || [];
    for (var i = 0; i < q.length; i++) {
      if (key && q[i].key === key) {
        softphoneSession.focusDialIndex = i;
        updateSoftphoneLeadNavUi();
        return;
      }
      if (num && normalizeDial(q[i].phone) === num) {
        softphoneSession.focusDialIndex = i;
        updateSoftphoneLeadNavUi();
        return;
      }
    }
  }

  function loadSoftphoneFocusLeadAtIndex(idx, opts) {
    opts = opts || {};
    var q = softphoneSession.focusDialQueue || [];
    if (!q.length) return false;
    var i = Math.max(0, Math.min(q.length - 1, idx));
    softphoneSession.focusDialIndex = i;
    var item = q[i];
    if (!item) return false;
    setSoftphoneDialNumber(item.phone);
    setSoftphoneLeadContext(item.key, item.title, item.phone);
    updateSoftphoneLeadNavUi();
    if (
      opts.autoCall &&
      !softphoneSession.wrapRequired &&
      softphoneSession.state !== 'dialing' &&
      softphoneSession.state !== 'in_call'
    ) {
      runSoftphoneAction('call');
    } else {
      softphoneSetStatus(
        'Loaded ' + String(item.title || 'lead') + ' — press the green call button on the keypad.',
      );
    }
    return true;
  }

  function stepSoftphoneFocusLead(delta, opts) {
    var q = softphoneSession.focusDialQueue || [];
    if (!q.length) {
      softphoneSetStatus('Open Contacts to load your focus list.', true);
      return;
    }
    if (softphoneSession.state === 'dialing' || softphoneSession.state === 'in_call') {
      softphoneSetStatus('End the current call before switching leads.', true);
      return;
    }
    softphoneClearWrapForLeadAdvance();
    var next = (softphoneSession.focusDialIndex || 0) + delta;
    loadSoftphoneFocusLeadAtIndex(next, opts || {});
    setSoftphoneTab('keypad');
  }

  function openSoftphoneContactOnKeypad(btn, opts) {
    opts = opts || {};
    if (!btn) return;
    applySoftphoneListSelection(btn);
    softphoneSetFocusDialIndexFromBtn(btn);
    setSoftphoneTab('keypad');
    updateSoftphoneCalleeDisplay();
    softphoneFocusDialInput();
    if (opts.autoCall) {
      runSoftphoneAction('call');
      return;
    }
    softphoneSetStatus('On keypad — press the green call button when ready.');
  }

  function renderSoftphoneFocusContacts() {
    if (!spContactsList) return;

    function apply(items, fromCache) {
      var normalized = (items || [])
        .map(normalizeFocusQueueContact)
        .filter(Boolean);
      if (normalized.length) writeFocusCallQueueCache(normalized);
      if (!softphoneQueueSource) setSoftphoneFocusDialQueue(normalized);
      if (spContactsMeta) {
        if (!normalized.length) {
          spContactsMeta.textContent =
            'No callable phone numbers in your focus queue. Open Money mode to work leads or add phones in the pipeline.';
        } else {
          spContactsMeta.textContent =
            normalized.length +
            ' focus contact' +
            (normalized.length === 1 ? '' : 's') +
            ' ready to dial.';
        }
      }
      paintSoftphoneContactRows(
        spContactsList,
        normalized,
        'softphone-queue-fill hover:text-brand-yellow',
        'softphone-queue-call',
      );
    }

    var domItems = parseFocusQueueEntriesFromDom();
    if (domItems.length) {
      apply(domItems, false);
      return;
    }

    var cached = readFocusCallQueueCache();
    if (cached.length) apply(cached, true);

    fetch('/focus/queue.json', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) {
        return readJsonReply(r);
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success || !Array.isArray(res.j.queue)) return;
        apply(res.j.queue, false);
      })
      .catch(function () {
        if (!cached.length && spContactsMeta) {
          spContactsMeta.textContent = 'Could not load focus contacts. Try again or open Money mode.';
        }
      });
  }
  window.__renderSoftphoneFocusContacts = renderSoftphoneFocusContacts;

  function normalizeRecentDialEntry(x) {
    if (!x) return null;
    if (typeof x === 'string') {
      var legacyNum = normalizeDial(x);
      return legacyNum ? { number: legacyNum, title: '', leadKey: '' } : null;
    }
    if (typeof x === 'object') {
      var number = normalizeDial(x.number || x.phone || '');
      if (!number) return null;
      return {
        number: number,
        title: String(x.title || '').trim(),
        leadKey: String(x.leadKey || x.key || '').trim(),
      };
    }
    return null;
  }

  function resolveSoftphoneLeadTitle(leadKey, phone) {
    var key = String(leadKey || '').trim().replace(/^lead:/i, '');
    var cached = readFocusCallQueueCache();
    if (key) {
      for (var i = 0; i < cached.length; i += 1) {
        if (normalizeFocusQueueKey(cached[i].key) === key) {
          return String(cached[i].title || '').trim();
        }
      }
      if (typeof window.__getSelectedLeadRowsForBulk === 'function') {
        var rows = window.__getSelectedLeadRowsForBulk() || [];
        for (var j = 0; j < rows.length; j += 1) {
          var rowKey = normalizeFocusQueueKey(softphoneQueueRowKey(rows[j]));
          if (rowKey === key) return softphoneQueueRowTitle(rows[j]);
        }
      }
      if (typeof window.__getActiveLeadPanelRow === 'function') {
        var panelRow = window.__getActiveLeadPanelRow();
        if (panelRow && normalizeFocusQueueKey(softphoneQueueRowKey(panelRow)) === key) {
          return softphoneQueueRowTitle(panelRow);
        }
      }
      var variants = [key, 'lead:' + key];
      for (var v = 0; v < variants.length; v += 1) {
        var row = document.querySelector(
          'tr.result-row[data-lead-key="' + CSS.escape(variants[v]) + '"]',
        );
        if (row) return softphoneQueueRowTitle(row);
      }
    }
    var dial = normalizeDial(phone);
    if (!dial) return '';
    for (var k = 0; k < cached.length; k += 1) {
      if (phonesMatchLoose(cached[k].phone, dial)) {
        return String(cached[k].title || '').trim();
      }
    }
    if (spContactLookupMemo) {
      if (!spContactLookupMemo.rowsByPhone) {
        var byPhone = Object.create(null);
        document.querySelectorAll('tr.result-row[data-phone]').forEach(function (row) {
          var d10 = phoneDigits10(row.dataset.phone || '');
          if (d10 && !byPhone[d10]) byPhone[d10] = row;
        });
        spContactLookupMemo.rowsByPhone = byPhone;
      }
      var hit = spContactLookupMemo.rowsByPhone[phoneDigits10(dial)];
      return hit ? softphoneQueueRowTitle(hit) : '';
    }
    var allRows = document.querySelectorAll('tr.result-row[data-phone]');
    for (var r = 0; r < allRows.length; r += 1) {
      if (phonesMatchLoose(allRows[r].dataset.phone || '', dial)) {
        return softphoneQueueRowTitle(allRows[r]);
      }
    }
    return '';
  }

  function resolveSoftphoneLeadKeyForPhone(phone, titleHint) {
    var dial = normalizeDial(phone);
    if (!dial) return '';
    var cached = readFocusCallQueueCache();
    for (var i = 0; i < cached.length; i += 1) {
      if (!phonesMatchLoose(cached[i].phone, dial)) continue;
      if (!titleHint || cached[i].title === titleHint) {
        return normalizeFocusQueueKey(cached[i].key);
      }
    }
    return '';
  }

  function enrichSoftphoneContactEntry(entry) {
    var out = {
      number: normalizeDial(entry.number || entry.phone || '') || String(entry.number || entry.phone || '').trim(),
      title: String(entry.title || '').trim(),
      leadKey: String(entry.leadKey || entry.key || '').trim(),
    };
    if (!out.number) return out;
    if (!out.title) out.title = resolveSoftphoneLeadTitle(out.leadKey, out.number);
    if (!out.leadKey) out.leadKey = resolveSoftphoneLeadKeyForPhone(out.number, out.title);
    if (!out.title && out.leadKey) out.title = resolveSoftphoneLeadTitle(out.leadKey, out.number);
    return out;
  }

  function hydrateSoftphoneContactTitles(entries, done) {
    var list;
    spContactLookupMemo = { queue: null };
    try {
      spContactLookupMemo.queue = readFocusCallQueueCache();
      list = (entries || []).map(enrichSoftphoneContactEntry);
    } finally {
      spContactLookupMemo = null;
    }
    var missing = list.filter(function (e) {
      return e.number && !e.title;
    });
    if (!missing.length) {
      done(list);
      return;
    }
    fetch('/leads/telephony/resolve-contacts', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ phones: missing.map(function (e) { return e.number; }) }),
    })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (data) {
        if (!data || !data.success || !Array.isArray(data.contacts)) {
          done(list);
          return;
        }
        var byPhone = {};
        data.contacts.forEach(function (c) {
          var p = normalizeDial(c.phone) || String(c.phone || '').trim();
          if (p) byPhone[p] = c;
          var d10 = phoneDigits10(c.phone);
          if (d10) byPhone['10:' + d10] = c;
        });
        var enriched = list.map(function (e) {
          if (e.title) return e;
          var hit = byPhone[e.number] || byPhone['10:' + phoneDigits10(e.number)];
          if (!hit) return e;
          return {
            number: e.number,
            title: String(hit.title || '').trim(),
            leadKey: String(hit.key || hit.leadKey || e.leadKey || '').trim(),
          };
        });
        done(enriched);
      })
      .catch(function () {
        done(list);
      });
  }

  function formatSoftphoneLeadAddress(lead) {
    if (!lead || typeof lead !== 'object') return '';
    var street = String(lead.address || lead.street || '').trim();
    if (/^n\/?a$/i.test(street) || street === '—' || street === '-') street = '';
    var city = String(lead.city || '').trim();
    var state = String(lead.state || '').trim();
    var zip = String(lead.zip || lead.postalCode || '').trim();
    street = street.replace(/,\s*(USA|United States)$/i, '');
    var cityLine = [city, state].filter(Boolean).join(', ');
    if (zip) cityLine = cityLine ? cityLine + ' ' + zip : zip;
    // Maps leads often store the full "street, city, ST zip" in address already.
    if (street && city && street.toLowerCase().indexOf(city.toLowerCase()) >= 0) return street;
    return [street, cityLine].filter(Boolean).join(', ');
  }

  function updateSoftphoneBizLeadMeta(opts) {
    opts = opts || {};
    var title = String(opts.title != null ? opts.title : softphoneSession.leadTitle || '').trim();
    if (!title && softphoneSession.leadKey) {
      title = resolveSoftphoneLeadTitle(softphoneSession.leadKey, spTo ? spTo.value : '');
    }
    var address = String(opts.address != null ? opts.address : softphoneSession.leadAddress || '').trim();
    if (spBizName) {
      if (title) {
        spBizName.textContent = title;
        spBizName.classList.remove('hidden');
      } else {
        spBizName.textContent = '';
        spBizName.classList.add('hidden');
      }
    }
    if (spBizAddress) {
      if (address) {
        spBizAddress.textContent = address;
        spBizAddress.classList.remove('hidden');
      } else {
        spBizAddress.textContent = '';
        spBizAddress.classList.add('hidden');
      }
    }
    if (spBizReview && (title || address || softphoneSession.leadKey)) {
      spBizReview.classList.remove('hidden');
    }
  }

  function updateSoftphoneCalleeDisplay() {
    if (spCalleeName) {
      var title = String(softphoneSession.leadTitle || '').trim();
      if (!title && softphoneSession.leadKey) {
        title = resolveSoftphoneLeadTitle(softphoneSession.leadKey, spTo ? spTo.value : '');
      }
      if (!title && spTo) {
        title = resolveSoftphoneLeadTitle('', spTo.value);
      }
      spCalleeName.textContent = title || '';
    }
    updateSoftphoneBizLeadMeta();
    syncSoftphoneCompactBarUi();
  }

  function setSoftphoneLeadContext(leadKey, title, phone) {
    softphoneSession.leadKey = String(leadKey || '').trim();
    softphoneSession.leadTitle = String(title || '').trim();
    if (!softphoneSession.leadTitle && softphoneSession.leadKey) {
      softphoneSession.leadTitle = resolveSoftphoneLeadTitle(
        softphoneSession.leadKey,
        phone || (spTo ? spTo.value : ''),
      );
    }
    updateSoftphoneCalleeDisplay();
    updateSoftphoneWrapLeadHint();
    syncSoftphoneBookmarkEnabled();
    if (!softphoneSession.leadKey) {
      softphoneSession.leadAddress = '';
      clearSoftphoneBizReview();
      paintSoftphoneBookmark(false);
      return;
    }
    hydrateSoftphoneLeadFromPanel();
    var smsPanel = document.getElementById('softphoneTabSms');
    if (smsPanel && !smsPanel.classList.contains('hidden') && typeof loadSoftphoneSmsTemplates === 'function') {
      loadSoftphoneSmsTemplates();
    }
  }

  function updateSoftphoneWrapLeadHint() {
    if (!spWrapLeadHint) return;
    var key = softphoneLeadStorageKey();
    var title = String(softphoneSession.leadTitle || '').trim();
    if (key && title) {
      spWrapLeadHint.textContent = title;
      spWrapLeadHint.title = title;
      return;
    }
    if (key) {
      spWrapLeadHint.textContent = 'Lead linked';
      spWrapLeadHint.title = key;
      return;
    }
    spWrapLeadHint.textContent = 'Dial a saved lead to sync GHL';
    spWrapLeadHint.title = '';
  }

  function scrollSoftphoneToWrapPanel() {
    // Disabled: auto-scrolling the keypad on every ENDED state felt like a trap
    // (especially after agent-first misses / voicemail). Quick log stays visible below.
    updateSoftphoneScrollHint();
  }

  function softphoneSkipWrap() {
    softphoneSetWrapRequired(false);
    softphoneSession.wasInCall = false;
    softphoneSession.stateVerbose = '';
    softphoneSetCallState('ready');
    softphoneSetTimerSeconds(0);
    softphoneRestoreDialButtons();
    softphoneSetStatus('Wrap-up skipped. Ready to dial again.');
    setSoftphoneWrapFeedback('Skipped — dial when ready.', false);
  }

  function softphoneQuickLogItems() {
    return (window.__QUICK_LOG && window.__QUICK_LOG.items) || [];
  }

  function softphoneQuickLogTagConfig() {
    return (window.__QUICK_LOG && window.__QUICK_LOG.tagConfig) || {};
  }

  function softphoneQuickLogItemForValue(value) {
    var v = String(value || '').trim();
    if (!v) return null;
    if (v.indexOf('status:') === 0) {
      var status = v.slice(7);
      return softphoneQuickLogItems().find(function (i) { return i.status === status; }) || null;
    }
    return softphoneQuickLogItems().find(function (i) { return i.disposition === v; }) || null;
  }

  function softphoneBtnSelectionValue(btn) {
    var disp = String(btn.getAttribute('data-disposition') || '').trim();
    if (disp) return disp;
    var status = String(btn.getAttribute('data-status') || '').trim();
    if (status) return 'status:' + status;
    return '';
  }

  function parseSoftphoneQuickLogSelection(value) {
    var v = String(value || '').trim();
    if (!v) return null;
    if (v.indexOf('status:') === 0) {
      var status = v.slice(7);
      var statusItem = softphoneQuickLogItems().find(function (i) { return i.status === status; });
      if (statusItem && statusItem.disposition) return { code: statusItem.disposition };
      return { status: status };
    }
    return { code: v };
  }

  function softphoneOutcomeLabel(value) {
    var item = softphoneQuickLogItemForValue(value);
    if (item && item.label) return item.label;
    return String(value || '').trim().replace(/_/g, ' ');
  }

  function setSoftphoneWrapFeedback(msg, isError) {
    if (!spWrapFeedback) return;
    spWrapFeedback.textContent = msg || '';
    spWrapFeedback.classList.toggle('text-rose-600', !!isError);
    spWrapFeedback.classList.toggle('dark:text-rose-400', !!isError);
    spWrapFeedback.classList.toggle('text-emerald-700', !!msg && !isError);
    spWrapFeedback.classList.toggle('dark:text-emerald-300', !!msg && !isError);
    spWrapFeedback.classList.toggle('text-slate-500', !msg);
    spWrapFeedback.classList.toggle('dark:text-slate-400', !msg);
  }

  function syncSoftphoneQuickLogButtons() {
    if (!spQuickLogRow || !spDisposition) return;
    var selected = String(spDisposition.value || '').trim();
    spQuickLogRow.querySelectorAll('.softphone-quick-log').forEach(function (btn) {
      var active = softphoneBtnSelectionValue(btn) === selected;
      btn.setAttribute('data-active', active ? 'true' : 'false');
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function softphoneQuickSetOutcome(value) {
    if (!spDisposition) return;
    var v = String(value || '').trim();
    if (!v) return;
    spDisposition.value = v;
    syncSoftphoneQuickLogButtons();
    var item = softphoneQuickLogItemForValue(v);
    if (spNotes && item && item.noteTemplate) {
      var existing = String(spNotes.value || '').trim();
      var templates = {};
      softphoneQuickLogItems().forEach(function (i) {
        var key = i.disposition || (i.status ? 'status:' + i.status : '');
        if (key && i.noteTemplate) templates[key] = i.noteTemplate;
      });
      var isExistingTemplate = Object.keys(templates).some(function (k) {
        return String(templates[k]) === existing;
      });
      if ((!existing || isExistingTemplate) && templates[v]) {
        spNotes.value = templates[v];
      }
    }
    if (spStatusSelect) {
      spStatusSelect.value = (item && item.status) || '';
    }
    syncSoftphoneFollowupStripForOutcome(v);
    setSoftphoneWrapFeedback('Quick log: ' + (softphoneOutcomeLabel(v) || v.replace(/_/g, ' ')), false);
  }

  function softphonePad2(n) {
    return String(n).padStart(2, '0');
  }

  function setSoftphoneFollowupDatetimeLocal(d) {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return;
    if (softphoneFollowupPicker && typeof softphoneFollowupPicker.setValue === 'function') {
      softphoneFollowupPicker.setValue(d);
      return;
    }
    if (!spFollowupAt) return;
    spFollowupAt.value =
      d.getFullYear() +
      '-' +
      softphonePad2(d.getMonth() + 1) +
      '-' +
      softphonePad2(d.getDate()) +
      'T' +
      softphonePad2(d.getHours()) +
      ':' +
      softphonePad2(d.getMinutes());
  }

  function markSoftphoneFollowupPreset(preset) {
    if (!spFollowupPresets || !spFollowupPresets.length) return;
    spFollowupPresets.forEach(function (btn) {
      var on = !!preset && btn.getAttribute('data-preset') === preset;
      btn.setAttribute('data-active', on ? 'true' : 'false');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function syncSoftphoneFollowupPresetsEnabled() {
    var on = !spFollowupEnable || !!spFollowupEnable.checked;
    if (!spFollowupPresets || !spFollowupPresets.length) return;
    spFollowupPresets.forEach(function (btn) {
      btn.disabled = false;
      btn.classList.remove('opacity-40');
      btn.setAttribute('data-off', on ? 'false' : 'true');
    });
  }

  function defaultSoftphoneFollowupDatetime() {
    var d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(10, 0, 0, 0);
    setSoftphoneFollowupDatetimeLocal(d);
    markSoftphoneFollowupPreset('tomorrow');
  }

  function applySoftphoneFollowupPreset(preset) {
    var d = new Date();
    if (preset === 'tomorrow') {
      d.setDate(d.getDate() + 1);
      d.setHours(10, 0, 0, 0);
    } else if (preset === '3days') {
      d.setDate(d.getDate() + 3);
      d.setHours(10, 0, 0, 0);
    } else if (preset === 'nextweek') {
      d.setDate(d.getDate() + 7);
      d.setHours(10, 0, 0, 0);
    } else if (preset === 'custom') {
      markSoftphoneFollowupPreset('custom');
      if (softphoneFollowupPicker && typeof softphoneFollowupPicker.open === 'function') {
        softphoneFollowupPicker.open();
      } else if (spFollowupAt && typeof spFollowupAt.showPicker === 'function') {
        try { spFollowupAt.showPicker(); } catch (_) {}
      }
      return;
    }
    setSoftphoneFollowupDatetimeLocal(d);
    markSoftphoneFollowupPreset(preset);
  }

  function syncSoftphoneFollowupStripForOutcome(value) {
    var item = softphoneQuickLogItemForValue(value);
    var needs = !item || !!item.enableFollowup;
    if (spFollowupStrip) spFollowupStrip.classList.remove('hidden');
    if (spFollowupEnable) spFollowupEnable.checked = needs;
    if (spFollowupWrap) spFollowupWrap.classList.toggle('hidden', !needs);
    syncSoftphoneFollowupPresetsEnabled();
    if (needs) defaultSoftphoneFollowupDatetime();
    else markSoftphoneFollowupPreset('');
    var summary = document.getElementById('softphoneQuickLogSummary');
    if (summary) {
      var label = softphoneOutcomeLabel(value);
      summary.textContent = label
        ? ('Selected: ' + label + (needs ? ' · follow-up ready above' : ' · no follow-up'))
        : 'Pick a quick log above · follow-up optional';
    }
  }

  function softphoneFollowUpPayload() {
    if (!spFollowupEnable || !spFollowupEnable.checked) return { skipFollowUp: true };
    var item = softphoneQuickLogItemForValue(spDisposition ? spDisposition.value : '');
    if (item && item.enableFollowup === false) return { skipFollowUp: true };
    var when = String((spFollowupAt && spFollowupAt.value) || '').trim();
    if (!when) {
      defaultSoftphoneFollowupDatetime();
      when = String((spFollowupAt && spFollowupAt.value) || '').trim();
    }
    if (!when) return { skipFollowUp: true };
    var parsed = new Date(when);
    if (Number.isNaN(parsed.getTime())) {
      setSoftphoneWrapFeedback('Invalid follow-up date/time.', true);
      return null;
    }
    return { scheduledAt: parsed.toISOString(), skipFollowUp: false };
  }

  function softphoneRequestTaskReminderPermission() {
    if (window.AgencyTaskReminders && typeof window.AgencyTaskReminders.ensurePermissionForScheduledTask === 'function') {
      return window.AgencyTaskReminders.ensurePermissionForScheduledTask();
    }
    if (!('Notification' in window)) return Promise.resolve('unsupported');
    if (Notification.permission !== 'default') return Promise.resolve(Notification.permission);
    return Promise.resolve(Notification.requestPermission()).catch(function () {
      return 'denied';
    });
  }

  function softphoneRefreshTaskReminders() {
    if (window.AgencyTaskReminders && typeof window.AgencyTaskReminders.refresh === 'function') {
      try { window.AgencyTaskReminders.refresh(); } catch (_) {}
    }
  }

  function softphoneBookmarkTitles(saved) {
    return saved
      ? { title: 'Bookmarked — tap to remove', label: 'Remove bookmark' }
      : { title: 'Bookmark lead for pipeline review', label: 'Bookmark lead' };
  }

  function paintSoftphoneBookmark(saved) {
    if (!spBookmark) return;
    var on = !!saved;
    spBookmark.dataset.saved = on ? '1' : '0';
    spBookmark.setAttribute('data-saved', on ? '1' : '0');
    spBookmark.setAttribute('aria-pressed', on ? 'true' : 'false');
    spBookmark.classList.toggle('softphone-chrome-btn--bookmarked', on);
    var titles = softphoneBookmarkTitles(on);
    spBookmark.setAttribute('title', titles.title);
    spBookmark.setAttribute('aria-label', titles.label);
    var svg = spBookmark.querySelector('svg');
    if (svg) svg.setAttribute('fill', on ? 'currentColor' : 'none');
  }

  function syncSoftphoneDncEnabled() {
    if (!spDnc) return;
    var key = softphoneLeadStorageKey();
    spDnc.disabled = !key;
    if (!key) spDnc.checked = false;
  }

  function softphonePipelineRowForKey(key) {
    var k = String(key || '').trim().replace(/^lead:/i, '');
    if (!k) return null;
    return document.querySelector(
      'tr.result-row[data-lead-key="' + CSS.escape(k) + '"], tr.result-row[data-lead-key="' + CSS.escape('lead:' + k) + '"]',
    );
  }

  function saveSoftphoneDnc() {
    var key = softphoneLeadStorageKey();
    if (!spDnc || !key) return;
    var on = !!spDnc.checked;
    spDnc.disabled = true;
    fetch('/leads/' + encodeURIComponent(key) + '/update', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ doNotCall: on }),
    })
      .then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok || !j || !j.success) throw new Error((j && j.error) || 'Could not update DNC');
        });
      })
      .then(function () {
        var row = softphonePipelineRowForKey(key);
        if (row) row.dataset.doNotCall = on ? '1' : '';
        document.dispatchEvent(
          new CustomEvent('adhello-lead-dnc-changed', { detail: { leadKey: key, doNotCall: on, source: 'softphone' } }),
        );
        setSoftphoneWrapFeedback(on ? 'Marked Do Not Call.' : 'DNC removed.', false);
      })
      .catch(function (err) {
        if (softphoneLeadStorageKey() === key) spDnc.checked = !on;
        setSoftphoneWrapFeedback((err && err.message) || 'Could not update DNC', true);
      })
      .finally(function () {
        syncSoftphoneDncEnabled();
      });
  }

  function syncSoftphoneBookmarkEnabled() {
    syncSoftphoneDncEnabled();
    if (!spBookmark) return;
    var key = softphoneLeadStorageKey();
    spBookmark.disabled = !key;
    if (!key) paintSoftphoneBookmark(false);
  }

  function syncPipelineBookmarkForLead(key, on) {
    var k = String(key || '').trim().replace(/^lead:/i, '');
    if (!k) return;
    var variants = [k, 'lead:' + k];
    variants.forEach(function (variant) {
      var row = document.querySelector(
        'tr.result-row[data-lead-key="' + CSS.escape(variant) + '"]',
      );
      if (!row || !row.dataset) return;
      row.dataset.bookmarked = on ? '1' : '0';
      row.dataset.bookmarkClient = '1';
      var btn = row.querySelector('.bookmark-btn');
      if (!btn) return;
      if (typeof window.markBookmarkSaved === 'function' && typeof window.markBookmarkUnsaved === 'function') {
        if (on) window.markBookmarkSaved(btn);
        else window.markBookmarkUnsaved(btn);
      } else {
        btn.dataset.saved = on ? '1' : '0';
        btn.setAttribute('data-saved', on ? '1' : '0');
        btn.classList.toggle('bookmark-btn--saved', on);
        btn.classList.toggle('bg-brand-yellow', on);
        btn.classList.toggle('text-brand-dark', on);
        btn.classList.toggle('border-brand-yellow', on);
      }
    });
    var list = window.INITIAL_SAVED_LEADS;
    if (Array.isArray(list)) {
      var full = 'lead:' + k;
      var rec = list.find(function (L) {
        return L && (L.key === full || L.key === k || String(L.key || '').replace(/^lead:/i, '') === k);
      });
      if (rec) rec.bookmarked = on;
    }
  }

  function toggleSoftphoneLeadBookmark() {
    if (!spBookmark || spBookmark.disabled || spBookmark.dataset.bookmarkBusy === '1') return;
    var key = softphoneLeadStorageKey();
    if (!key) {
      softphoneSetStatus('Open a saved lead to bookmark it.', true);
      setSoftphoneWrapFeedback('Link a lead before bookmarking.', true);
      return;
    }
    var next = spBookmark.dataset.saved !== '1';
    spBookmark.dataset.bookmarkBusy = '1';
    spBookmark.setAttribute('aria-busy', 'true');
    paintSoftphoneBookmark(next);
    syncPipelineBookmarkForLead(key, next);
    fetch('/leads/' + encodeURIComponent(key) + '/update', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ bookmarked: next }),
    })
      .then(function (r) {
        return r.json().then(function (j) {
          return { ok: r.ok, j: j || {} };
        });
      })
      .then(function (res) {
        if (!res.ok || !res.j.success) {
          throw new Error((res.j && res.j.error) || 'Could not update bookmark');
        }
        paintSoftphoneBookmark(next);
        syncPipelineBookmarkForLead(key, next);
        var msg = next ? 'Lead bookmarked for pipeline review.' : 'Bookmark removed.';
        softphoneSetStatus(msg);
        if (typeof window.showProspectToast === 'function') window.showProspectToast(msg);
        else if (typeof window.showAppToast === 'function') {
          window.showAppToast(msg, { variant: 'success' });
        }
      })
      .catch(function (err) {
        paintSoftphoneBookmark(!next);
        syncPipelineBookmarkForLead(key, !next);
        var msg = (err && err.message) || 'Could not update bookmark';
        softphoneSetStatus(msg, true);
        if (typeof window.showAppToast === 'function') {
          window.showAppToast(msg, { variant: 'error' });
        }
      })
      .finally(function () {
        delete spBookmark.dataset.bookmarkBusy;
        spBookmark.removeAttribute('aria-busy');
      });
  }

  function readSoftphoneQuickLogSelection() {
    if (!spDisposition) return null;
    var value = String(spDisposition.value || '').trim();
    if (!value) return null;
    var item = softphoneQuickLogItemForValue(value);
    if (item) {
      return {
        label: item.label,
        disposition: item.disposition || '',
        status: item.status || '',
        value: value,
      };
    }
    var parsed = parseSoftphoneQuickLogSelection(value);
    if (!parsed) return null;
    return {
      label: softphoneOutcomeLabel(value),
      disposition: parsed.code || '',
      status: parsed.status || '',
      value: value,
    };
  }

  function softphoneLeadStorageKey() {
    return String(softphoneSession.leadKey || '').trim().replace(/^lead:/i, '');
  }

  function clearSoftphoneBizReview() {
    softphoneSession.leadAddress = '';
    if (spBizReview) spBizReview.classList.add('hidden');
    if (spBizName) {
      spBizName.textContent = '';
      spBizName.classList.add('hidden');
    }
    if (spBizAddress) {
      spBizAddress.textContent = '';
      spBizAddress.classList.add('hidden');
    }
    if (spBizReviewStars) spBizReviewStars.innerHTML = '';
    if (spBizReviewScore) spBizReviewScore.textContent = '—';
    if (spBizReviewFresh) spBizReviewFresh.textContent = '';
  }

  function paintSoftphoneBizReview(opts) {
    opts = opts || {};
    if (!spBizReview) return;
    var rating = Number(opts.rating || 0);
    var reviews = parseInt(opts.reviews, 10) || 0;
    var last30 = parseInt(opts.reviewsLast30Days, 10);
    if (!Number.isFinite(last30)) last30 = -1;
    var title = String(opts.title != null ? opts.title : softphoneSession.leadTitle || '').trim();
    var address = String(opts.address != null ? opts.address : softphoneSession.leadAddress || '').trim();
    var hasLeadMeta = !!(title || address || softphoneSession.leadKey);
    var hasSignal = rating > 0 || reviews > 0 || !!opts.loadingReviews || hasLeadMeta;
    if (!hasSignal) {
      spBizReview.classList.add('hidden');
      return;
    }
    spBizReview.classList.remove('hidden');
    updateSoftphoneBizLeadMeta({ title: title, address: address });
    if (spBizReviewStars) {
      if (rating > 0 && typeof window.__renderStarsInElement === 'function') {
        window.__renderStarsInElement(spBizReviewStars, rating, 'w-3.5 h-3.5');
      } else {
        spBizReviewStars.innerHTML = '';
      }
    }
    if (spBizReviewScore) {
      if (rating > 0) {
        spBizReviewScore.textContent =
          rating.toFixed(1) +
          ' · ' +
          reviews +
          ' review' +
          (reviews === 1 ? '' : 's');
      } else if (reviews > 0) {
        spBizReviewScore.textContent = reviews + ' review' + (reviews === 1 ? '' : 's');
      } else if (opts.loadingReviews) {
        spBizReviewScore.textContent = 'Loading reviews…';
      } else if (hasLeadMeta) {
        spBizReviewScore.textContent = 'No reviews yet';
      } else {
        spBizReviewScore.textContent = 'Reviews';
      }
    }
    if (spBizReviewFresh) {
      spBizReviewFresh.textContent =
        last30 > 0 ? last30 + ' in last 30 days' : last30 === 0 ? 'No recent reviews' : '';
    }
  }

  function softphoneReviewFromDomRow(key) {
    var k = String(key || '').trim().replace(/^lead:/i, '');
    if (!k) return null;
    var variants = [k, 'lead:' + k];
    for (var i = 0; i < variants.length; i += 1) {
      var row = document.querySelector(
        'tr.result-row[data-lead-key="' + CSS.escape(variants[i]) + '"]',
      );
      if (!row || !row.dataset) continue;
      var rating = parseFloat(row.dataset.rating || row.dataset.totalScore || '') || 0;
      var reviews = parseInt(row.dataset.reviews || row.dataset.reviewsCount || '', 10) || 0;
      var last30 = parseInt(row.dataset.reviewsLast30Days || '', 10);
      return {
        rating: rating,
        reviews: reviews,
        reviewsLast30Days: Number.isFinite(last30) ? last30 : null,
      };
    }
    return null;
  }

  function hydrateSoftphoneLeadFromPanel() {
    var key = softphoneLeadStorageKey();
    syncSoftphoneBookmarkEnabled();
    if (!key) {
      clearSoftphoneBizReview();
      paintSoftphoneBookmark(false);
      return;
    }
    var fromDom = softphoneReviewFromDomRow(key);
    if (fromDom && (fromDom.rating > 0 || fromDom.reviews > 0)) {
      paintSoftphoneBizReview({
        rating: fromDom.rating,
        reviews: fromDom.reviews,
        reviewsLast30Days: fromDom.reviewsLast30Days,
      });
    } else if (spBizReview) {
      spBizReview.classList.remove('hidden');
      if (spBizReviewScore) spBizReviewScore.textContent = 'Loading reviews…';
    }
    var rowBookmarked = false;
    try {
      var row = softphonePipelineRowForKey(key);
      if (spDnc && row && row.dataset) {
        spDnc.checked = row.dataset.doNotCall === '1' || row.dataset.doNotCall === 'true';
      }
      if (row && row.dataset && row.dataset.bookmarked === '1') rowBookmarked = true;
      else if (row) {
        var bb = row.querySelector('.bookmark-btn');
        if (bb && (bb.dataset.saved === '1' || bb.classList.contains('bookmark-btn--saved'))) {
          rowBookmarked = true;
        }
      }
    } catch (_) {}
    if (rowBookmarked) paintSoftphoneBookmark(true);
    fetch('/leads/' + encodeURIComponent(key) + '/panel-data?enrich=0', {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.success || !data.lead) return;
        if (softphoneLeadStorageKey() !== key) return;
        var lead = data.lead;
        paintSoftphoneBookmark(!!lead.bookmarked);
        if (spDnc) spDnc.checked = !!lead.doNotCall;
        syncSoftphoneBookmarkEnabled();
        if (spStatusSelect && !(spDisposition && String(spDisposition.value || '').trim())) {
          spStatusSelect.value = '';
        }
        // Do not auto-fill No pickup from dial-start auto-disposition — leaves wrap empty for a real choice.
        if (spDisposition && !String(spDisposition.value || '').trim()) {
          var lastDisp = String(lead.lastDisposition || '').trim();
          var lastSource = String(lead.lastDispositionSource || lead.dispositionSource || '').trim();
          if (lastDisp && lastSource !== 'auto_dial' && lastDisp !== 'no_answer') {
            spDisposition.value = lastDisp;
            syncSoftphoneQuickLogButtons();
            syncSoftphoneFollowupStripForOutcome(lastDisp);
          }
        }
        if (spNotes && lead.lastDispositionNotes && !String(spNotes.value || '').trim()) {
          var notes = String(lead.lastDispositionNotes);
          if (!/^No pickup/i.test(notes)) spNotes.value = notes;
        }
        if (lead.title && !String(softphoneSession.leadTitle || '').trim()) {
          softphoneSession.leadTitle = String(lead.title).trim();
          updateSoftphoneCalleeDisplay();
        } else if (lead.title) {
          softphoneSession.leadTitle = String(lead.title).trim();
        }
        softphoneSession.leadAddress = formatSoftphoneLeadAddress(lead);
        updateSoftphoneBizLeadMeta({
          title: softphoneSession.leadTitle,
          address: softphoneSession.leadAddress,
        });
        var rating = Number(lead.totalScore || lead.rating || 0) || 0;
        var reviews = parseInt(lead.reviewsCount != null ? lead.reviewsCount : lead.reviews, 10) || 0;
        var last30 = parseInt(lead.reviewsLast30Days, 10);
        paintSoftphoneBizReview({
          rating: rating,
          reviews: reviews,
          reviewsLast30Days: Number.isFinite(last30) ? last30 : null,
          title: softphoneSession.leadTitle,
          address: softphoneSession.leadAddress,
        });
      })
      .catch(function () {
        if (softphoneLeadStorageKey() !== key || !spBizReviewScore) return;
        if (/Loading reviews/i.test(spBizReviewScore.textContent || '')) spBizReviewScore.textContent = 'Reviews';
      });
  }

  function applySoftphoneStatusIfNeeded(key) {
    if (!key || !spStatusSelect) return Promise.resolve();
    var status = String(spStatusSelect.value || '').trim();
    if (!status) return Promise.resolve();
    return fetch('/leads/' + encodeURIComponent(key) + '/update', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ status: status }),
    }).then(function (r) {
      return r.json().then(function (j) {
        if (!r.ok || !j.success) throw new Error((j && j.error) || 'Could not save pipeline status.');
        return j;
      });
    });
  }

  function applySoftphoneQuickLogIfNeeded(opts) {
    opts = opts || {};
    var key = softphoneLeadStorageKey();
    if (!key || !spDisposition) return Promise.resolve();
    var parsed = parseSoftphoneQuickLogSelection(spDisposition.value);
    if (!parsed) return Promise.resolve();
    var notes = spNotes ? String(spNotes.value || '').trim() : '';
    if (parsed.code) {
      var body = { code: parsed.code, notes: notes };
      if (opts.deferGhlSync) body.deferGhlSync = true;
      var followPayload = softphoneFollowUpPayload();
      if (followPayload === null) return Promise.reject(new Error('Invalid follow-up date/time.'));
      if (followPayload.skipFollowUp) body.skipFollowUp = true;
      else if (followPayload.scheduledAt) body.scheduledAt = followPayload.scheduledAt;
      return fetch('/leads/' + encodeURIComponent(key) + '/disposition', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      }).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok || !j.success) throw new Error((j && j.error) || 'Could not save disposition.');
          if (j.scheduledAt && !j.skipFollowUp) {
            setSoftphoneWrapFeedback('Logged — follow-up task scheduled.', false);
            softphoneRequestTaskReminderPermission().then(function () {
              softphoneRefreshTaskReminders();
            });
          }
          return j;
        });
      });
    }
    if (parsed.status) {
      return fetch('/leads/' + encodeURIComponent(key) + '/update', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ status: parsed.status }),
      }).then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok || !j.success) throw new Error((j && j.error) || 'Could not save status.');
          return j;
        });
      });
    }
    return Promise.resolve();
  }

  function softphoneGhlPushPayload(key) {
    var payload = { leadKeys: [key] };
    var parsed = parseSoftphoneQuickLogSelection(spDisposition ? spDisposition.value : '');
    var notes = spNotes ? String(spNotes.value || '').trim() : '';
    if (parsed && parsed.code) {
      payload.disposition = parsed.code;
      if (notes) payload.dispositionNotes = notes;
    }
    return payload;
  }

  function softphoneUnlockAfterWrap() {
    softphoneSession.callSid = '';
    softphoneResetRecordingState();
    softphoneStopPolling();
    softphoneClearWebrtcSession();
    softphoneSetWrapRequired(false);
    softphoneSetCallState('ready');
  }

  function softphoneWrapNextStepHint(disp) {
    var d = String(disp || '').trim();
    if (/callback/i.test(d)) return 'Auto workflow: schedule callback task + send confirmation SMS.';
    if (/no.?answer|voicemail/i.test(d)) return 'Auto workflow: queue retry window + send follow-up SMS.';
    if (/connected/i.test(d)) return 'Auto workflow: send recap SMS/email and set next-step task.';
    return 'Auto workflow: update pipeline status and assign follow-up owner.';
  }

  function saveSoftphoneWrapContext(opts) {
    opts = opts || {};
    var key = softphoneLeadStorageKey();
    if (!key) return Promise.resolve();
    return applySoftphoneStatusIfNeeded(key)
      .then(function () { return applySoftphoneQuickLogIfNeeded({ deferGhlSync: !!opts.deferGhlSync }); });
  }

  function pushSoftphoneLeadToGhl() {
    var spPushGhl = document.getElementById('softphonePushGhlBtn') || spCompleteWrap;
    if (window.__softphonePushGhlInFlight) return Promise.resolve();
    var key = softphoneLeadStorageKey();
    if (!key) {
      setSoftphoneWrapFeedback('Open a saved lead to sync to GHL.', true);
      softphoneSetStatus('Link a saved lead to sync to Go High Level.', true);
      return Promise.resolve();
    }
    var selection = readSoftphoneQuickLogSelection();
    if (!selection) {
      setSoftphoneWrapFeedback('Pick a quick log first.', true);
      softphoneSetStatus('Select a quick log before syncing to GHL.', true);
      return Promise.resolve();
    }

    var labelDefault = spPushGhl ? String(spPushGhl.textContent || '').trim() || 'Sync GHL' : 'Sync GHL';
    window.__softphonePushGhlInFlight = true;
    if (spPushGhl) {
      spPushGhl.disabled = true;
      spPushGhl.setAttribute('aria-busy', 'true');
      spPushGhl.textContent = 'Syncing…';
    }
    setSoftphoneWrapFeedback('Saving disposition and notes…', false);

    return saveSoftphoneWrapContext({ deferGhlSync: true })
      .then(function () {
        var payload = softphoneGhlPushPayload(key);
        setSoftphoneWrapFeedback('Syncing to Go High Level…', false);
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var abortTimer = null;
        if (controller) {
          abortTimer = setTimeout(function () {
            try { controller.abort(); } catch (_) {}
          }, 55000);
        }
        return fetch('/ghl/push', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined,
        })
          .then(function (r) {
            return r.json().then(function (j) {
              return { ok: r.ok, j: j };
            }).catch(function () {
              throw new Error('GHL sync returned an invalid response.');
            });
          })
          .finally(function () {
            if (abortTimer) clearTimeout(abortTimer);
          });
      })
      .then(function (res) {
        var data = res.j || {};
        if (!res.ok || !data.success) throw new Error((data && data.error) || 'GHL sync failed');
        var result = data.results && data.results[0] ? data.results[0] : null;
        var actionTags = result && Array.isArray(result.actionTags) ? result.actionTags : [];
        var tagLabel = actionTags.length
          ? actionTags[0].replace(/^AO:\s*/i, '')
          : (selection.disposition ? selection.disposition.replace(/_/g, ' ') : selection.label);
        var msg = 'GHL sync complete';
        if (tagLabel) msg += ' · AO: ' + tagLabel;
        setSoftphoneWrapFeedback(msg, false);
        softphoneSetStatus(msg);
        if (spPushGhl) {
          spPushGhl.textContent = '✓ Saved & synced';
          setTimeout(function () {
            if (spPushGhl.textContent === '✓ Saved & synced') spPushGhl.textContent = labelDefault;
          }, 1800);
        }
        if (spNextStep) {
          spNextStep.textContent = softphoneWrapNextStepHint(
            selection.label || softphoneOutcomeLabel(selection.disposition || selection.value),
          );
          spNextStep.classList.remove('hidden');
        }
        softphoneUnlockAfterWrap();
        softphoneSetStatus('Synced to GHL. Ready for next dial.');
        if (typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('adhello-softphone-wrap-complete', {
              detail: {
                leadKey: key,
                disposition: selection.disposition || selection.value,
                notes: spNotes ? String(spNotes.value || '').trim() : '',
                number: String(softphoneSession.activeNumber || (spTo ? spTo.value : '')),
                ghlSynced: true,
              },
            })
          );
        }
      })
      .catch(function (err) {
        var msg =
          err && err.name === 'AbortError'
            ? 'GHL sync timed out. Check Integrations, then try again.'
            : ((err && err.message) || 'GHL sync failed.');
        if (spSyncGhlOnDone && spSyncGhlOnDone.checked) {
          msg += ' Notes are saved — uncheck Sync to GHL and tap Done to finish.';
        }
        setSoftphoneWrapFeedback(msg, true);
        softphoneSetStatus(msg, true);
        if (spPushGhl) spPushGhl.textContent = labelDefault;
      })
      .finally(function () {
        window.__softphonePushGhlInFlight = false;
        if (spPushGhl) {
          spPushGhl.disabled = false;
          spPushGhl.removeAttribute('aria-busy');
          if (/^Syncing/i.test(String(spPushGhl.textContent || ''))) spPushGhl.textContent = labelDefault;
        }
      });
  }

  function buildSoftphoneContactListRow(item, fillClass, callClass, metaLine, queueIndex) {
    var row = document.createElement('div');
    row.className = 'softphone-contact-row';
    var body = document.createElement('div');
    body.className = 'softphone-contact-row__body';
    var num = String(item.number || item.phone || '').trim();
    var title = String(item.title || '').trim();
    var leadKey = String(item.leadKey || item.key || '').trim();
    var idx =
      typeof queueIndex === 'number'
        ? queueIndex
        : typeof item.queueIndex === 'number'
          ? item.queueIndex
          : null;
    var fillBtn = document.createElement('button');
    fillBtn.type = 'button';
    fillBtn.className = fillClass + ' text-left block w-full min-w-0';
    fillBtn.setAttribute('data-number', num);
    fillBtn.setAttribute('data-lead-key', leadKey);
    fillBtn.setAttribute('data-title', title);
    if (idx !== null && !isNaN(idx)) fillBtn.setAttribute('data-queue-index', String(idx));
    if (title) {
      var nameEl = document.createElement('span');
      nameEl.className = 'block text-sm font-semibold text-slate-800 dark:text-white leading-snug line-clamp-2';
      nameEl.textContent = title;
      fillBtn.appendChild(nameEl);
      var phoneEl = document.createElement('span');
      phoneEl.className =
        'block text-[11px] tabular-nums text-slate-500 dark:text-slate-400 mt-0.5';
      phoneEl.textContent = num;
      fillBtn.appendChild(phoneEl);
    } else {
      fillBtn.className +=
        ' text-sm font-semibold text-slate-800 dark:text-white hover:text-brand-yellow tabular-nums';
      fillBtn.textContent = num;
    }
    body.appendChild(fillBtn);
    var meta = String(metaLine || item.metaLine || '').trim();
    if (meta) {
      var metaEl = document.createElement('p');
      metaEl.className = 'softphone-contact-row__meta truncate';
      metaEl.textContent = meta;
      body.appendChild(metaEl);
    }
    var callBtn = document.createElement('button');
    callBtn.type = 'button';
    callBtn.className =
      callClass +
      ' softphone-contact-row__call softphone-queue-dial';
    callBtn.setAttribute('data-number', num);
    callBtn.setAttribute('data-lead-key', leadKey);
    callBtn.setAttribute('data-title', title);
    if (idx !== null && !isNaN(idx)) callBtn.setAttribute('data-queue-index', String(idx));
    callBtn.textContent = 'Call';
    row.appendChild(body);
    row.appendChild(callBtn);
    return row;
  }

  function applySoftphoneListSelection(btn) {
    if (!btn) return;
    var n = String(btn.getAttribute('data-number') || '');
    var lk = String(btn.getAttribute('data-lead-key') || '');
    var title = String(btn.getAttribute('data-title') || '');
    spTo.value = n;
    setSoftphoneLeadContext(lk, title, n);
  }

  var SOFTPHONE_RECENT_CAP = 50;
  function getRecentDials() {
    try {
      var raw = localStorage.getItem(SOFTPHONE_RECENT_KEY) || '[]';
      var arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr
        .map(function (x) {
          return normalizeRecentDialEntry(x);
        })
        .filter(Boolean)
        .slice(0, SOFTPHONE_RECENT_CAP);
    } catch (_) {
      return [];
    }
  }
  function saveRecentDials(arr) {
    try {
      localStorage.setItem(
        SOFTPHONE_RECENT_KEY,
        JSON.stringify((arr || []).slice(0, SOFTPHONE_RECENT_CAP)),
      );
    } catch (_) {}
  }
  function addRecentDial(num, meta) {
    meta = meta && typeof meta === 'object' ? meta : {};
    var n = normalizeDial(num);
    if (!n) return;
    var leadKey = String(meta.leadKey || '').trim();
    var title = String(meta.title || '').trim();
    if (!title && leadKey) title = resolveSoftphoneLeadTitle(leadKey, n);
    var entry = { number: n, title: title, leadKey: leadKey };
    var cur = getRecentDials().filter(function (x) {
      return x.number !== n;
    });
    cur.unshift(entry);
    saveRecentDials(cur);
    renderRecentDials();
  }
  function renderRecentDials() {
    if (!spRecentList) return;
    var list = getRecentDials();
    hydrateSoftphoneContactTitles(list, function (enriched) {
      if (!spRecentList) return;
      var changed = enriched.some(function (e, i) {
        return (e.title && list[i] && !list[i].title) || (e.leadKey && list[i] && !list[i].leadKey);
      });
      if (changed) saveRecentDials(enriched);
      spRecentList.innerHTML = '';
      if (!enriched.length) {
        spRecentList.innerHTML = '<p class="text-xs text-brand-muted">No recent numbers yet.</p>';
        return;
      }
      enriched.forEach(function (item) {
        spRecentList.appendChild(
          buildSoftphoneContactListRow(
            item,
            'softphone-recent-fill hover:text-brand-yellow',
            'softphone-recent-call',
          ),
        );
      });
      if (typeof window.__renderSoftphoneDirectMailQueue === 'function') {
        var mailPanel = document.getElementById('softphoneTabDirectMail');
        if (mailPanel && !mailPanel.classList.contains('hidden')) {
          window.__renderSoftphoneDirectMailQueue();
        }
      }
    });
  }
  function setSoftphoneCallerIdMobileWrapVisible(show) {
    if (!spCallerIdMobileWrap) return;
    if (show) {
      spCallerIdMobileWrap.classList.remove('hidden');
      spCallerIdMobileWrap.removeAttribute('hidden');
      spCallerIdMobileWrap.setAttribute('aria-hidden', 'false');
    } else {
      spCallerIdMobileWrap.classList.add('hidden');
      spCallerIdMobileWrap.setAttribute('hidden', '');
      spCallerIdMobileWrap.setAttribute('aria-hidden', 'true');
    }
  }

  function softphoneTrunkFromNumber() {
    var picked = spFrom && spFrom.value ? String(spFrom.value).trim() : '';
    return picked || spActiveFrom || spDefaultFrom || '';
  }

  function renderSoftphoneCallerIdSelect(agentPhone, bankNumbers, selectedLeadCallerId) {
    if (!spCallerIdSelect) return;
    var mode = String(spWorkspaceCallMode || '').trim();
    var agent = normalizeDial(agentPhone || spAgentPhoneCached || '');
    var bank = Array.isArray(bankNumbers) ? bankNumbers : spBankNumbers;
    if (!Array.isArray(bank) || !bank.length) bank = spBankNumbers || [];
    var seen = {};
    spCallerIdSelect.innerHTML = '';

    // My device dialer: leads see the personal cell/SIM you dial with — not SignalWire CIDs.
    if (mode === 'browser_device') {
      if (agent) {
        var deviceOpt = document.createElement('option');
        deviceOpt.value = agent;
        deviceOpt.textContent = formatCallerIdCompact(agent) + ' · my device';
        spCallerIdSelect.appendChild(deviceOpt);
        var changeOpt = document.createElement('option');
        changeOpt.value = '__change_mobile__';
        changeOpt.textContent = 'Change / add number…';
        spCallerIdSelect.appendChild(changeOpt);
        spCallerIdSelect.value = agent;
        seen[agent] = true;
        setSoftphoneCallerIdMobileWrapVisible(false);
      } else {
        var missingOpt = document.createElement('option');
        missingOpt.value = '__set_mobile__';
        missingOpt.textContent = 'Set the phone you call with…';
        spCallerIdSelect.appendChild(missingOpt);
        spCallerIdSelect.value = '__set_mobile__';
        setSoftphoneCallerIdMobileWrapVisible(true);
      }
      if (spCallerIdMobile && agent && !String(spCallerIdMobile.value || '').trim()) {
        spCallerIdMobile.value = agent;
      }
      updateSoftphoneAgentRingLine();
      updateSoftphoneOutboundMeta();
      return;
    }

    var selected = normalizeDial(selectedLeadCallerId || spLeadCallerId || spActiveFrom || spDefaultFrom || '');
    // Never use personal cell as caller ID — SignalWire rejects it and it confuses agents.
    if (agent && selected === agent) selected = '';
    bank.forEach(function (n) {
      var v = normalizeDial(n);
      if (!v || seen[v]) return;
      if (agent && v === agent) return;
      seen[v] = true;
      var opt = document.createElement('option');
      var owned =
        Array.isArray(spSignalwireNumbers) &&
        spSignalwireNumbers.length &&
        spSignalwireNumbers.indexOf(v) !== -1;
      opt.value = v;
      opt.textContent =
        formatCallerIdCompact(v) + (owned || !spSignalwireNumbers.length ? ' · workspace' : ' · not in SignalWire');
      if (!owned && spSignalwireNumbers.length) {
        opt.disabled = true;
      }
      spCallerIdSelect.appendChild(opt);
    });
    // Prefer a SignalWire-owned workspace number when current selection is invalid.
    if (
      selected &&
      Array.isArray(spSignalwireNumbers) &&
      spSignalwireNumbers.length &&
      spSignalwireNumbers.indexOf(selected) === -1
    ) {
      selected = '';
    }
    if (selected && seen[selected]) {
      spCallerIdSelect.value = selected;
      spLeadCallerId = selected;
    } else if (bank.length) {
      var preferredBank = normalizeDial(spActiveFrom || spDefaultFrom || bank[0]);
      if (preferredBank && agent && preferredBank === agent) preferredBank = '';
      if (preferredBank && seen[preferredBank]) {
        spCallerIdSelect.value = preferredBank;
        spLeadCallerId = preferredBank;
      } else {
        var first = normalizeDial(bank[0]);
        if (agent && first === agent) {
          first = normalizeDial(bank.find(function (n) { return normalizeDial(n) !== agent; }) || '');
        }
        spCallerIdSelect.value = first || '';
        spLeadCallerId = first || '';
      }
    } else {
      spCallerIdSelect.value = '';
      spLeadCallerId = '';
    }
    if (spCallerIdMobileWrap) {
      spCallerIdMobileWrap.classList.add('hidden');
      spCallerIdMobileWrap.setAttribute('hidden', '');
      spCallerIdMobileWrap.setAttribute('aria-hidden', 'true');
    }
    updateSoftphoneAgentRingLine();
    updateSoftphoneOutboundMeta();
  }

  function updateSoftphoneAgentRingLine() {
    if (!spAgentRingWrap) return;
    var mode = String(spWorkspaceCallMode || '').trim();
    if (mode !== 'agent_first') {
      spAgentRingWrap.classList.add('hidden');
      return;
    }
    spAgentRingWrap.classList.remove('hidden');
    var agent = normalizeDial(spAgentPhoneCached || (spAgentPhone && spAgentPhone.value) || '');
    var missing = !agent;
    if (spAgentRingLine) {
      spAgentRingLine.textContent = missing
        ? 'Not set — calls will not place'
        : formatCallerIdDisplay(agent);
      spAgentRingLine.classList.toggle('text-rose-600', missing);
      spAgentRingLine.classList.toggle('dark:text-rose-400', missing);
      spAgentRingLine.classList.toggle('text-slate-800', !missing);
      spAgentRingLine.classList.toggle('dark:text-white', !missing);
    }
    if (spAgentRingHint) {
      spAgentRingHint.textContent = missing
        ? 'Agent first needs your personal cell on file. Workspace numbers are caller ID only — set Your mobile below.'
        : 'After Call, dial the workspace number from this cell — we bridge the lead. Carriers often block SignalWire from ringing you.';
    }
    if (spAgentRingFixBtn) {
      spAgentRingFixBtn.classList.toggle('hidden', !missing);
    }
  }

  function saveSoftphoneLeadCallerId(nextId, opts) {
    opts = opts || {};
    var normalized = normalizeDial(nextId);
    if (!normalized) return Promise.resolve();
    var trunk = softphoneTrunkFromNumber();
    var body = { leadCallerId: normalized };
    if (opts.alsoAgentPhone) body.agentPhone = normalized;
    return fetch('/workspace/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    })
      .then(function (r) { return readJsonReply(r); })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) {
          throw new Error((res.j && res.j.error) || 'Could not save caller ID.');
        }
        spLeadCallerId = normalized;
        if (opts.alsoAgentPhone) {
          spAgentPhoneCached = normalized;
          if (spAgentPhone) spAgentPhone.value = normalized;
        }
        if (spFrom && Array.isArray(spSignalwireNumbers) && spSignalwireNumbers.includes(normalized)) {
          spFrom.value = normalized;
          spActiveFrom = normalized;
        }
        updateSoftphoneOutboundMeta();
        if (spCallerIdMobileHint) spCallerIdMobileHint.textContent = 'Saved — this cell will ring first on agent-first calls.';
        updateSoftphoneAgentRingLine();
      });
  }

  function updateSoftphoneOutboundMeta() {
    if (!spOutboundMeta) return;
    var mode = String(spWorkspaceCallMode || '').trim();
    var trunk = softphoneTrunkFromNumber();
    var device = normalizeDial(spAgentPhoneCached || (spAgentPhone && spAgentPhone.value) || '');
    var display =
      mode === 'browser_device' ? device || spLeadCallerId || trunk || '' : spLeadCallerId || trunk || '';
    spOutboundMeta.textContent = 'Current outbound: ' + (display || '—');
    var line = document.getElementById('softphoneCallingFromLine');
    if (line) {
      if (mode === 'browser_device') {
        line.textContent = device
          ? 'Leads see ' +
            formatCallerIdDisplay(device) +
            ' — the number on the phone you dial with (My device dialer).'
          : 'Set the phone number you call with below — that is the caller ID leads will see.';
      } else if (display && trunk && display !== trunk) {
        line.textContent =
          'Leads see ' +
          formatCallerIdDisplay(display) +
          ' · outbound via ' +
          formatCallerIdDisplay(trunk);
      } else if (trunk) {
        line.textContent = 'Outbound line for this call (caller ID — not the phone that rings you)';
      } else {
        line.textContent = 'Set a default in Workspace → Phone bank';
      }
    }
    if (spCallerIdSelect && spCallerIdSelect.value !== '__set_mobile__') {
      var current =
        mode === 'browser_device'
          ? normalizeDial(device)
          : normalizeDial(spLeadCallerId || trunk);
      if (current) {
        var hasOpt = Array.prototype.some.call(spCallerIdSelect.options, function (o) {
          return o.value === current;
        });
        if (hasOpt) spCallerIdSelect.value = current;
      }
    }
    updateSoftphoneAgentRingLine();
  }
  function softphoneModeDescription(mode, hasRelayWebrtc) {
    var m = String(mode || '').trim() || 'cloud_dial';
    if (m === 'cloud_dial') {
      if (hasRelayWebrtc) {
        return 'Call routing: Cloud + browser audio — pick your Bluetooth headset in Settings, then call.';
      }
      return 'Call routing: Cloud (SignalWire) — the server places the call. No in-tab audio until WebRTC is configured (Workspace phone bank + SIGNALWIRE_SPACE_URL on the server).';
    }
    if (m === 'agent_first') {
      return 'Call routing: Agent first — tap Call, then dial the workspace number from your cell; we bridge the lead (avoids carrier spam filters).';
    }
    if (m === 'browser_device') {
      return 'Call routing: My device dialer — Call opens your system phone / headset app. Set the phone number you call with as caller ID.';
    }
    if (hasRelayWebrtc) {
      return 'Call may use in-browser WebRTC if enabled. In-tab audio on WebRTC only; otherwise use cloud or device mode in Workspace.';
    }
    return 'Tip: WebRTC not available. In Workspace, use Cloud or My device dialer, and set SIGNALWIRE_SPACE_URL if you need browser calling.';
  }
  function callRoutingModeShortLabel(m) {
    var v = String(m || '').trim();
    if (v === 'agent_first') return 'Agent first';
    if (v === 'browser_device') return 'My device dialer';
    return 'Cloud dial';
  }
  function updateSoftphoneSettingsPanels() {
    var mode = String(spWorkspaceCallMode || 'cloud_dial').trim();
    var spAgentPhoneWrap = document.getElementById('softphoneAgentPhoneWrap');
    var spBrowserAudioSection = document.getElementById('softphoneBrowserAudioSection');
    var spSettingsModeDetail = document.getElementById('softphoneSettingsModeDetail');
    var spAgentPhoneLabel = document.getElementById('softphoneAgentPhoneLabel');
    var spAgentPhoneHint = document.getElementById('softphoneAgentPhoneHint');
    var spAgentTestActions = document.getElementById('softphoneAgentTestActions');
    var needsPersonalPhone = mode === 'agent_first' || mode === 'browser_device';
    if (spAgentPhoneWrap) spAgentPhoneWrap.classList.toggle('hidden', !needsPersonalPhone);
    if (spBrowserAudioSection) spBrowserAudioSection.classList.toggle('hidden', mode === 'browser_device');
    if (spAgentTestActions) spAgentTestActions.classList.toggle('hidden', mode !== 'agent_first');
    if (spAgentPhoneLabel) {
      spAgentPhoneLabel.textContent =
        mode === 'browser_device'
          ? 'Phone number you call with (caller ID)'
          : 'Your mobile (agent first)';
    }
    if (spAgentPhoneHint) {
      spAgentPhoneHint.textContent =
        mode === 'browser_device'
          ? 'Personal cell in E.164 (the SIM/line on the phone you dial with). Leads see this as caller ID when Call opens your device dialer.'
          : 'Personal cell in E.164. Agent first: tap Call, then dial the workspace number from this phone — we bridge the lead. (Carriers often block SignalWire from ringing you; dial-in avoids that.)';
    }
    if (spSettingsModeDetail) {
      spSettingsModeDetail.textContent = softphoneModeDescription(mode, spRelayWebrtc).replace(/^Call routing:\s*/i, '');
    }
    updateSoftphoneAgentRingLine();
    if (typeof renderSoftphoneCallerIdSelect === 'function') {
      renderSoftphoneCallerIdSelect(spAgentPhoneCached, spBankNumbers, spLeadCallerId);
    }
  }
  function renderSoftphoneWebrtcDiagnostics(payload) {
    var wrap = document.getElementById('softphoneWebrtcDiagnostics');
    var list = document.getElementById('softphoneWebrtcChecklist');
    var summary = document.getElementById('softphoneWebrtcDiagSummary');
    if (!wrap || !list || !summary) return;
    if (!payload || !payload.success) {
      wrap.classList.remove('hidden');
      list.innerHTML = '<li class="text-rose-600 dark:text-rose-400">Could not load WebRTC diagnostics.</li>';
      summary.textContent = '';
      return;
    }
    wrap.classList.remove('hidden');
    list.innerHTML = '';
    (payload.checks || []).forEach(function (check) {
      var li = document.createElement('li');
      li.setAttribute('data-webrtc-ok', check.ok ? '1' : '0');
      li.className = check.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300';
      li.textContent = (check.ok ? '✓ ' : '• ') + check.label + ' — ' + (check.detail || '');
      list.appendChild(li);
    });
    var modeNow = String(payload.callMode || spWorkspaceCallMode || '').trim();
    if (modeNow === 'agent_first') {
      summary.className = 'mt-2 text-[10px] font-semibold leading-snug text-emerald-700 dark:text-emerald-300';
      summary.textContent =
        'Agent first does not need in-tab audio. After Call, dial the workspace number from your cell — we bridge the lead.';
    } else if (payload.readyForInTabAudio) {
      summary.className = 'mt-2 text-[10px] font-semibold leading-snug text-emerald-700 dark:text-emerald-300';
      summary.textContent = 'Ready for in-tab call audio. Place a call — status should say “Connecting via browser audio”.';
    } else {
      summary.className = 'mt-2 text-[10px] font-semibold leading-snug text-amber-700 dark:text-amber-300';
      summary.textContent =
        'Not ready for in-tab audio yet. Fix the items above on Render or in Workspace → Phone bank, redeploy, then hard-refresh.';
    }
    spRelayWebrtc = !!payload.relayWebrtcAvailable;
    if (spModeLine) {
      spModeLine.textContent = softphoneModeDescription(spWorkspaceCallMode, spRelayWebrtc);
    }
    var spSettingsModeDetail = document.getElementById('softphoneSettingsModeDetail');
    if (spSettingsModeDetail) {
      spSettingsModeDetail.textContent = softphoneModeDescription(
        spWorkspaceCallMode,
        spRelayWebrtc,
      ).replace(/^Call routing:\s*/i, '');
    }
  }
  var softphoneWebrtcDiagAbort = null;
  var softphoneWebrtcDiagInflight = null;
  var softphoneWebrtcDiagSeq = 0;
  function refreshSoftphoneWebrtcDiagnostics() {
    var fromPick = spFrom && spFrom.value ? String(spFrom.value) : '';
    var q = '/leads/telephony/webrtc-diagnostics';
    if (fromPick) q += '?fromNumber=' + encodeURIComponent(fromPick);
    if (softphoneWebrtcDiagInflight && softphoneWebrtcDiagInflight.q === q) {
      return softphoneWebrtcDiagInflight.promise;
    }
    if (softphoneWebrtcDiagAbort) {
      try {
        softphoneWebrtcDiagAbort.abort('superseded');
      } catch (_) {}
    }
    var mySeq = ++softphoneWebrtcDiagSeq;
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    softphoneWebrtcDiagAbort = controller;
    var abortTimer = null;
    if (controller) {
      abortTimer = setTimeout(function () {
        try {
          if (typeof controller.abort === 'function') {
            try {
              controller.abort(new DOMException('Diagnostics timed out', 'TimeoutError'));
            } catch (_) {
              controller.abort();
            }
          }
        } catch (_) {}
      }, 18000);
    }
    var listEl = document.getElementById('softphoneWebrtcChecklist');
    if (listEl && mySeq === softphoneWebrtcDiagSeq && !listEl.querySelector('[data-webrtc-ok]')) {
      listEl.innerHTML = '<li class="text-slate-500 dark:text-slate-400">Checking WebRTC…</li>';
    }
    var promise = fetch(q, {
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
      credentials: 'same-origin',
    })
      .then(function (r) {
        return r
          .json()
          .then(function (j) {
            return { ok: r.ok, j: j };
          })
          .catch(function () {
            throw new Error('Diagnostics returned non-JSON (sign-in expired or server redeploying). Hard-refresh and try again.');
          });
      })
      .then(function (res) {
        if (mySeq !== softphoneWebrtcDiagSeq) return null;
        if (!res.ok || !res.j || !res.j.success) {
          throw new Error((res.j && res.j.error) || 'Diagnostics unavailable');
        }
        renderSoftphoneWebrtcDiagnostics(res.j);
        return res.j;
      })
      .catch(function (err) {
        if (mySeq !== softphoneWebrtcDiagSeq) return null;
        var msg = err && err.message ? String(err.message) : '';
        if (/superseded/i.test(msg)) return null;
        if (
          (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) ||
          /aborted|timeout/i.test(msg)
        ) {
          msg = 'Timed out talking to the server. Hard-refresh after Render finishes deploying, then reopen Settings.';
        }
        var wrap = document.getElementById('softphoneWebrtcDiagnostics');
        var list = document.getElementById('softphoneWebrtcChecklist');
        var summary = document.getElementById('softphoneWebrtcDiagSummary');
        if (wrap) wrap.classList.remove('hidden');
        if (list) {
          list.innerHTML =
            '<li class="text-rose-600 dark:text-rose-400">Could not load WebRTC diagnostics' +
            (msg ? ' — ' + msg.slice(0, 160) : '') +
            '</li>';
        }
        if (summary) {
          summary.className = 'mt-2 text-[10px] font-semibold leading-snug text-amber-700 dark:text-amber-300';
          summary.textContent =
            'Diagnostics failed. Hard-refresh, or use Call routing → Agent first to ring your mobile instead of browser audio.';
        }
        return null;
      })
      .finally(function () {
        if (abortTimer) clearTimeout(abortTimer);
        if (softphoneWebrtcDiagInflight && softphoneWebrtcDiagInflight.seq === mySeq) {
          softphoneWebrtcDiagInflight = null;
        }
        if (softphoneWebrtcDiagAbort === controller) softphoneWebrtcDiagAbort = null;
      });
    softphoneWebrtcDiagInflight = { q: q, promise: promise, seq: mySeq };
    return promise;
  }
  function updateSoftphoneCallModeUi() {
    if (spCallModeSelect) spCallModeSelect.value = spWorkspaceCallMode || 'cloud_dial';
    if (spModeLine) spModeLine.textContent = softphoneModeDescription(spWorkspaceCallMode, spRelayWebrtc);
    updateSoftphoneSettingsPanels();
    updateSoftphoneSmsRouteHint();
    var wbtn = document.getElementById('callRoutingWalkthroughSoftphoneBtn');
    if (wbtn) {
      wbtn.textContent = 'Guided setup for call routing · ' + callRoutingModeShortLabel(spWorkspaceCallMode);
    }
  }
  function openSoftphoneSettingsTab() {
    setSoftphoneTab('settings');
  }
  function softphoneAnnounce(msg) {
    if (!spLive) return;
    spLive.textContent = String(msg || '');
  }
  function formatTimer(sec) {
    var s = Math.max(0, parseInt(sec, 10) || 0);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return String(m).padStart(2, '0') + ':' + String(r).padStart(2, '0');
  }
  function softphoneSetTimerSeconds(sec) {
    if (!spTimer) return;
    spTimer.textContent = formatTimer(sec);
    syncSoftphoneCompactBarUi();
    syncNavBarCallIndicator();
  }
  function syncNavBarCallIndicator() {
    if (!navCallLine) return;
    var state = String(softphoneSession.state || 'idle').toLowerCase();
    var timerText = spTimer ? spTimer.textContent : '00:00';
    var device = softphoneIsDeviceHandoffActive();
    var label = 'Idle';
    if (state === 'dialing') label = 'Dialing';
    else if (state === 'in_call') {
      label = device
        ? 'On phone · tap Call done'
        : softphoneSession.hold
          ? 'On hold · ' + timerText
          : 'On call · ' + timerText;
    } else if (state === 'ended') label = 'Wrap-up';
    else if (state === 'ready') label = 'Ready';
    navCallLine.textContent = label;
    if (navCallDot) {
      navCallDot.className = 'shrink-0 w-2 h-2 rounded-full ';
      if (state === 'dialing') navCallDot.className += 'bg-amber-500 motion-safe:animate-pulse';
      else if (state === 'in_call') navCallDot.className += 'bg-emerald-500 motion-safe:animate-pulse';
      else if (state === 'ended') navCallDot.className += 'bg-rose-500';
      else if (state === 'ready') navCallDot.className += 'bg-brand-yellow';
      else navCallDot.className += 'bg-slate-400';
    }
    if (spOpen) {
      var activeCall = state === 'dialing' || state === 'in_call';
      spOpen.classList.toggle('ring-2', activeCall);
      spOpen.classList.toggle('ring-emerald-400/60', activeCall);
      spOpen.classList.toggle('shadow-lg', activeCall);
      spOpen.classList.toggle('shadow-emerald-400/30', activeCall);
    }
    if (spOpenIcon) {
      spOpenIcon.classList.toggle('motion-safe:animate-pulse', state === 'dialing' || state === 'in_call');
      spOpenIcon.classList.toggle('text-emerald-500', state === 'in_call');
      spOpenIcon.classList.toggle('text-amber-500', state === 'dialing');
      if (state !== 'dialing' && state !== 'in_call') {
        spOpenIcon.classList.remove('text-emerald-500', 'text-amber-500');
      }
    }
    if (typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('adhello-softphone-state', {
          detail: {
            state: state,
            timer: timerText,
            number: String(softphoneSession.activeNumber || ''),
            leadKey: String(softphoneSession.leadKey || ''),
            wrapRequired: !!softphoneSession.wrapRequired,
            modalOpen: !!(spModal && !spModal.classList.contains('hidden')),
          },
        })
      );
    }
  }
  function softphoneStopTimer() {
    if (softphoneSession.timerTicker) {
      clearInterval(softphoneSession.timerTicker);
      softphoneSession.timerTicker = null;
    }
  }
  function softphoneStartTimer() {
    if (!softphoneSession.startedAtMs) softphoneSession.startedAtMs = Date.now();
    softphoneStopTimer();
    softphoneSession.timerTicker = setInterval(function () {
      var deltaSec = Math.floor((Date.now() - softphoneSession.startedAtMs) / 1000);
      softphoneSetTimerSeconds(deltaSec);
    }, 1000);
  }
  function updateStatusPill() {
    if (spStatusPill) {
      var state = String(softphoneSession.state || 'idle').toLowerCase();
      var label = state;
      var cls = 'border-brand-border/60 dark:border-white/15 bg-white/80 dark:bg-slate-800 text-brand-muted';
      if (state === 'dialing') {
        label = softphoneSession.stateVerbose || 'dialing';
        cls = 'border-amber-300/70 dark:border-amber-700/60 bg-amber-500/10 text-amber-700 dark:text-amber-300';
      } else if (state === 'in_call') {
        label = softphoneIsDeviceHandoffActive()
          ? 'on phone'
          : softphoneSession.hold
            ? 'on hold'
            : 'connected';
        cls = softphoneIsDeviceHandoffActive()
          ? 'border-sky-300/70 dark:border-sky-700/60 bg-sky-500/10 text-sky-800 dark:text-sky-200'
          : 'border-emerald-300/70 dark:border-emerald-700/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
      } else if (state === 'ended') {
        cls = 'border-rose-300/70 dark:border-rose-700/60 bg-rose-500/10 text-rose-700 dark:text-rose-300';
      } else if (state === 'ready') {
        label = 'ready';
        cls = 'border-brand-yellow/50 bg-brand-yellow/10 text-brand-dark dark:text-brand-yellow';
      }
      spStatusPill.className = 'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-widest ' + cls;
      spStatusPill.textContent = label;
    }
    syncSoftphoneCompactBarUi();
    syncNavBarCallIndicator();
  }
  function updateAudioPulse() {
    if (!spAudioPulse) return;
    // Device dialer has no in-tab audio — don't fake a live pulse.
    var active =
      (softphoneSession.state === 'in_call' || softphoneSession.state === 'dialing') &&
      !softphoneIsDeviceHandoffActive();
    if (active) spAudioPulse.classList.remove('hidden');
    else spAudioPulse.classList.add('hidden');
  }
  function updateControlToggles() {
    if (spMute) {
      spMute.classList.toggle('bg-brand-yellow/20', !!softphoneSession.muted);
      spMute.classList.toggle('border-brand-yellow/60', !!softphoneSession.muted);
    }
    if (spHold) {
      spHold.classList.toggle('bg-brand-yellow/20', !!softphoneSession.hold);
      spHold.classList.toggle('border-brand-yellow/60', !!softphoneSession.hold);
    }
    if (spSpeaker) {
      spSpeaker.classList.toggle('bg-brand-yellow/20', !!softphoneSession.speaker);
      spSpeaker.classList.toggle('border-brand-yellow/60', !!softphoneSession.speaker);
    }
  }
  function softphoneResetRecordingState() {
    softphoneSession.recordingSid = '';
    softphoneSession.recordingPending = false;
    updateRecordingToggle();
  }
  function updateRecordingToggle() {
    if (!spRecord) return;
    var can =
      softphoneSession.state === 'in_call' &&
      !!String(softphoneSession.callSid || '').trim() &&
      !!softphoneSession.isCloudPstn;
    var active = !!String(softphoneSession.recordingSid || '').trim();
    var busy = !!softphoneSession.recordingPending;
    var enable = can && !busy;
    spRecord.disabled = !enable;
    spRecord.classList.toggle('opacity-40', !enable);
    spRecord.classList.toggle('pointer-events-none', !enable);
    spRecord.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (active) {
      spRecord.classList.add('bg-rose-600', 'text-white', 'border-rose-500/80', 'dark:bg-rose-600');
      spRecord.classList.remove('bg-white/80', 'dark:bg-slate-800/80', 'text-brand-dark', 'dark:text-white');
      spRecord.textContent = 'On';
    } else {
      spRecord.classList.remove('bg-rose-600', 'text-white', 'border-rose-500/80', 'dark:bg-rose-600');
      spRecord.classList.add('bg-white/80', 'dark:bg-slate-800/80', 'text-brand-dark', 'dark:text-white');
      spRecord.textContent = 'Rec';
    }
    if (can) {
      spRecord.title = active
        ? 'Stop recording (SignalWire carrier capture)'
        : 'Start recording (SignalWire carrier capture)';
    } else if (softphoneSession.state === 'in_call' && softphoneSession.webrtc) {
      spRecord.title =
        'In-browser WebRTC has no server call id — set Workspace call routing to Cloud dial to record via the carrier.';
    } else if (softphoneSession.state === 'in_call' && !softphoneSession.callSid) {
      spRecord.title =
        'This call has no server call id — use Cloud dial from the softphone to enable carrier recording.';
    } else {
      spRecord.title = 'Recording is available when a cloud PSTN call is connected.';
    }
    var lp = document.getElementById('leadPanelRecordToggle');
    if (lp) {
      lp.disabled = !enable;
      lp.classList.toggle('opacity-40', !enable);
      lp.classList.toggle('pointer-events-none', !enable);
      lp.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) {
        lp.classList.add('bg-rose-600', 'text-white', 'border-rose-500', 'dark:bg-rose-600');
        lp.classList.remove('bg-white/80', 'dark:bg-slate-800/80', 'text-brand-dark', 'dark:text-white');
        lp.textContent = 'On';
      } else {
        lp.classList.remove('bg-rose-600', 'text-white', 'border-rose-500', 'dark:bg-rose-600');
        lp.classList.add('bg-white/80', 'dark:bg-slate-800/80', 'text-brand-dark', 'dark:text-white');
        lp.textContent = 'Rec';
      }
      lp.title = spRecord.title;
    }
  }
  function performCloudRecordingToggle() {
    if (softphoneSession.recordingPending) return;
    if (
      softphoneSession.state !== 'in_call' ||
      !String(softphoneSession.callSid || '').trim() ||
      !softphoneSession.isCloudPstn
    ) {
      softphoneSetStatus(
        softphoneSession.webrtc
          ? 'Recording uses SignalWire on the carrier leg. Switch Workspace call routing to Cloud dial, or continue without recording.'
          : 'Recording needs an active cloud (PSTN) call with a server call id.',
        true,
      );
      return;
    }
    var recSid = String(softphoneSession.recordingSid || '').trim();
    if (recSid) {
      softphoneSession.recordingPending = true;
      updateRecordingToggle();
      fetch('/leads/telephony/call-control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ action: 'record_stop', recordingSid: recSid }),
      })
        .then(function (r) {
          return readJsonReply(r);
        })
        .then(function (res) {
          if (!res.ok || !res.j || !res.j.success) {
            throw new Error((res.j && res.j.error) || 'Stop recording failed.');
          }
          softphoneSession.recordingSid = '';
          softphoneSetStatus('Recording stopped.');
        })
        .catch(function (err) {
          softphoneSetStatus((err && err.message) || 'Stop recording failed.', true);
        })
        .finally(function () {
          softphoneSession.recordingPending = false;
          updateRecordingToggle();
        });
      return;
    }
    softphoneSession.recordingPending = true;
    updateRecordingToggle();
    fetch('/leads/telephony/call-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'record_start', callSid: softphoneSession.callSid }),
    })
      .then(function (r) {
        return readJsonReply(r);
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) {
          throw new Error((res.j && res.j.error) || 'Start recording failed.');
        }
        softphoneSession.recordingSid = String((res.j && res.j.recordingSid) || '').trim();
        softphoneSetStatus('Recording started (carrier capture).');
      })
      .catch(function (err) {
        softphoneSetStatus((err && err.message) || 'Start recording failed.', true);
      })
      .finally(function () {
        softphoneSession.recordingPending = false;
        updateRecordingToggle();
      });
  }
  window.__adhelloToggleCloudRecording = performCloudRecordingToggle;
  window.__adhelloSyncRecordingControls = updateRecordingToggle;
  function softphoneSetStatus(msg, isErr) {
    if (!spStatus) return;
    spStatus.textContent = msg || '';
    spStatus.className = 'softphone-status-line ' + (isErr ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400');
    spStatus.title = msg || '';
    if (msg) softphoneAnnounce(msg);
  }
  function softphoneIsDeviceHandoffActive() {
    if (String(softphoneSession.dialMode || '').trim() !== 'browser_device') return false;
    if (softphoneSession.state !== 'in_call') return false;
    if (String(softphoneSession.callSid || '').trim()) return false;
    return true;
  }

  function softphoneIsDeviceDialerCall() {
    if (String(softphoneSession.callSid || '').trim()) return false;
    var mode = String(softphoneSession.dialMode || '').trim() || String(spWorkspaceCallMode || '').trim();
    return mode === 'browser_device';
  }

  function updateSoftphoneHangupButtonLabel() {
    var device = softphoneIsDeviceHandoffActive();
    if (spInCallBar) {
      spInCallBar.classList.toggle('softphone-in-call--device', softphoneIsDeviceDialerCall());
    }
    if (spHangup) {
      spHangup.textContent = device ? 'Call done' : 'Hang up';
      spHangup.setAttribute(
        'title',
        device ? 'Mark device call finished (native dialer cannot report hang-up)' : 'End call (Esc)',
      );
      spHangup.setAttribute('aria-label', device ? 'Mark device call done' : 'Hang up call');
    }
    if (spCompactHangup) {
      spCompactHangup.textContent = device ? 'Done' : 'Hang up';
      spCompactHangup.setAttribute(
        'title',
        device ? 'Mark device call finished' : 'Hang up',
      );
      spCompactHangup.setAttribute('aria-label', device ? 'Mark device call done' : 'Hang up call');
    }
  }

  function softphoneCompleteDeviceHandoff(msg, opts) {
    opts = opts || {};
    softphoneSession.deviceHandoffPending = false;
    softphoneSession.deviceHandoffHiddenAt = 0;
    softphoneStopTimer();
    softphoneStopPolling();
    softphoneClearMasterDialWatchdog();
    softphoneSession.callSid = '';
    softphoneSession.isCloudPstn = false;
    softphoneSession.wasInCall = true;
    softphoneSetWrapRequired(opts.requireWrap !== false);
    softphoneSetCallState('ended');
    softphoneSetStatus(
      msg ||
        'Device call finished. Log the outcome below, or dial the next lead.',
      !!opts.isError,
    );
    updateSoftphoneHangupButtonLabel();
    setSoftphoneTab('keypad');
    softphoneScrollKeypadTo(null);
    setTimeout(updateSoftphoneScrollHint, 120);
  }

  /** Scroll only the keypad pane — scrollIntoView also pans the iOS viewport under the fixed panel. */
  function softphoneScrollKeypadTo(target) {
    if (!spKeypadScroll) return;
    var top = 0;
    if (target) {
      top =
        target.getBoundingClientRect().top -
        spKeypadScroll.getBoundingClientRect().top +
        spKeypadScroll.scrollTop -
        8;
    }
    top = Math.max(0, top);
    try {
      spKeypadScroll.scrollTo({ top: top, behavior: 'smooth' });
    } catch (_) {
      spKeypadScroll.scrollTop = top;
    }
  }

  function softphoneMaybeEndDeviceHandoffFromReturn() {
    if (!softphoneSession.deviceHandoffPending) return;
    if (!softphoneIsDeviceHandoffActive()) return;
    var opened = softphoneSession.deviceHandoffAt || 0;
    var hiddenAt = softphoneSession.deviceHandoffHiddenAt || 0;
    var now = Date.now();
    // Need enough time away in the native dialer so we don't end on the tel: handoff itself.
    if (opened && now - opened < 3500) return;
    if (hiddenAt && now - hiddenAt < 1200) return;
    if (!hiddenAt && opened && now - opened < 8000) return;
    softphoneCompleteDeviceHandoff(
      'Back from your phone — call marked done. Quick log is optional, or dial next.',
    );
  }

  function softphoneMarkDeviceHandoffHidden() {
    if (!softphoneSession.deviceHandoffPending) return;
    if (!softphoneIsDeviceHandoffActive()) return;
    softphoneSession.deviceHandoffHiddenAt = Date.now();
  }
  function updateCallStateLabel() {
    if (!spCallState) return;
    var s = String(softphoneSession.state || 'idle');
    var verbose = String(softphoneSession.stateVerbose || '').trim();
    if (s === 'idle' || s === 'ready' || s === 'ended') {
      spCallState.textContent = s;
      return;
    }
    if (softphoneIsDeviceHandoffActive()) {
      spCallState.textContent = 'on your phone · tap Call done when finished';
      return;
    }
    if (softphoneSession.isCloudPstn) {
      if (s === 'dialing') { spCallState.textContent = 'dialing · cloud (PSTN only)' + (verbose ? ' · ' + verbose : ''); return; }
      if (s === 'in_call') { spCallState.textContent = 'connected · no audio in this tab'; return; }
    } else if (softphoneSession.webrtc) { spCallState.textContent = s + ' · WebRTC' + (verbose ? ' · ' + verbose : ''); return; }
    spCallState.textContent = s;
  }
  function softphoneInCallBarBelowFold() {
    if (!spKeypadTab || !spKeypadScroll || !spQuickLogBar) return false;
    if (spKeypadTab.classList.contains('hidden')) return false;
    var viewBottom = spKeypadScroll.getBoundingClientRect().bottom;
    return spQuickLogBar.getBoundingClientRect().top + 24 > viewBottom;
  }
  function updateSoftphoneScrollHint() {
    if (!spScrollHint) return;
    var show = softphoneInCallBarBelowFold();
    var changed = spScrollHint.classList.contains('hidden') === show;
    spScrollHint.classList.toggle('hidden', !show);
    if (changed) softphoneScheduleKeypadFit();
  }

  var spKeypadDock = spKeypadTab ? spKeypadTab.querySelector('.softphone-keypad-dock') : null;
  var spKeypadMain = spKeypadTab ? spKeypadTab.querySelector('.softphone-main-screen') : null;
  var spKeypadFitRaf = 0;
  // Dock height ≈ 4 key rows + 3 row gaps (0.16) + call button (0.97), in key-size units.
  var SP_KEYPAD_HEIGHT_UNITS = 5.45;

  function softphoneScheduleKeypadFit() {
    if (spKeypadFitRaf) return;
    spKeypadFitRaf = requestAnimationFrame(function () {
      spKeypadFitRaf = 0;
      softphoneFitKeypad();
    });
  }

  /** Grow the dial pad into the free space under the lead info so the keypad fills the first screen. */
  function softphoneFitKeypad() {
    if (!spKeypadDock || !spKeypadMain || !spKeypadScroll || !spKeypadTab) return;
    if (spKeypadTab.classList.contains('hidden') || !spKeypadScroll.clientHeight) return;
    var padTop = parseFloat(getComputedStyle(spKeypadScroll).paddingTop) || 0;
    var targetH = spKeypadScroll.clientHeight - padTop;
    var maxByWidth = spKeypadDock.clientWidth / 3.6;
    var clamp = function (s) {
      return Math.floor(Math.max(48, Math.min(s, maxByWidth, 92)));
    };
    spKeypadDock.classList.add('is-fit');
    var size = clamp(56);
    spKeypadDock.style.setProperty('--sp-key', size + 'px');
    var prevBottom = spKeypadMain.getBoundingClientRect().top;
    for (var el = spKeypadDock.previousElementSibling; el; el = el.previousElementSibling) {
      var r = el.getBoundingClientRect();
      if (r.height > 0) {
        prevBottom = r.bottom + (parseFloat(getComputedStyle(el).marginBottom) || 0);
        break;
      }
    }
    var spare = spKeypadDock.getBoundingClientRect().top - prevBottom - 4;
    if (spare > 0) {
      size = clamp(size + spare / SP_KEYPAD_HEIGHT_UNITS);
      spKeypadDock.style.setProperty('--sp-key', size + 'px');
    }
    for (var pass = 0; pass < 2; pass += 1) {
      var over = spKeypadMain.offsetHeight - targetH;
      if (over <= 1) break;
      size = clamp(size - Math.ceil(over / SP_KEYPAD_HEIGHT_UNITS));
      spKeypadDock.style.setProperty('--sp-key', size + 'px');
    }
  }

  if (spKeypadMain && typeof ResizeObserver === 'function') {
    var spKeypadRo = new ResizeObserver(softphoneScheduleKeypadFit);
    if (spKeypadScroll) spKeypadRo.observe(spKeypadScroll);
    Array.prototype.forEach.call(spKeypadMain.children, function (child) {
      if (child !== spKeypadDock) spKeypadRo.observe(child);
    });
  }
  function softphoneSetCallState(state) {
    var prev = softphoneSession.state;
    softphoneSession.state = state;
    // Wrap-up is optional — never lock Call/VM behind an outcome (that blocked redial after misses).
    if (spCall) spCall.disabled = state === 'dialing';
    if (spVm) spVm.disabled = state === 'dialing';
    if (state === 'in_call') {
      softphoneSession.wasInCall = true;
      if (!softphoneSession.startedAtMs) softphoneSession.startedAtMs = Date.now();
      if (softphoneSession.dialWatchdog) {
        clearTimeout(softphoneSession.dialWatchdog);
        softphoneSession.dialWatchdog = null;
      }
      // Native device dialer cannot report hang-up — don't run a fake live call timer.
      if (
        String(softphoneSession.dialMode || '').trim() === 'browser_device' &&
        !String(softphoneSession.callSid || '').trim()
      ) {
        softphoneStopTimer();
        softphoneSetTimerSeconds(0);
        if (spTimer) spTimer.textContent = '—';
      } else {
        softphoneStartTimer();
      }
    } else if (state === 'ended' || state === 'idle' || state === 'ready') {
      softphoneStopTimer();
      if (state !== 'in_call' && prev !== 'in_call') softphoneSetTimerSeconds(0);
      if (state === 'ready' || state === 'idle') softphoneRestoreDialButtons();
      if (state === 'ready' || state === 'idle') {
        softphoneSession.deviceHandoffPending = false;
        softphoneSession.deviceHandoffAt = 0;
        softphoneSession.deviceHandoffHiddenAt = 0;
      }
    }
    updateCallStateLabel();
    updateSoftphoneCallAudioModeLine();
    updateStatusPill();
    updateAudioPulse();
    updateControlToggles();
    updateRecordingToggle();
    updateSoftphoneHangupButtonLabel();
    syncNavBarCallIndicator();
    var inCallBarActive = state === 'dialing' || state === 'in_call' || state === 'ended';
    var callerIdBox = document.querySelector('.softphone-calling-from');
    if (callerIdBox) {
      callerIdBox.classList.toggle('softphone-calling-from--live', state === 'in_call' || state === 'dialing');
    }
    if (spInCallBar) {
      spInCallBar.classList.toggle('hidden', !inCallBarActive);
    }
    if (inCallBarActive && spKeypadTab && spInCallBar) {
      requestAnimationFrame(function () {
        requestAnimationFrame(updateSoftphoneScrollHint);
      });
    } else {
      updateSoftphoneScrollHint();
    }
    updateSoftphoneLeadNavUi();
    updateSoftphoneRedialUi();
    maybeAutoCompactSoftphone();
  }
  function softphoneStopPolling() {
    if (softphoneSession.pollTimer) {
      clearInterval(softphoneSession.pollTimer);
      softphoneSession.pollTimer = null;
    }
  }
  function softphoneHangupAlreadyFinishedMessage(msg) {
    return /completed call|not in-progress|already ended|already completed|cannot update/i.test(
      String(msg || ''),
    );
  }
  function requestSoftphoneCloudHangup(callSid) {
    var sid = String(callSid || softphoneSession.callSid || '').trim();
    if (!sid || softphoneSession.hangupInFlight) return Promise.resolve({ alreadyCompleted: true });
    softphoneSession.hangupInFlight = true;
    softphoneSession.callSid = '';
    softphoneStopPolling();
    return fetch('/leads/telephony/call-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ action: 'hangup', callSid: sid }),
    })
      .then(function (r) {
        return readJsonReply(r);
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) {
          var errMsg = (res.j && res.j.error) || 'Hangup failed.';
          if (softphoneHangupAlreadyFinishedMessage(errMsg)) {
            return { alreadyCompleted: true };
          }
          throw new Error(errMsg);
        }
        return { alreadyCompleted: !!(res.j && res.j.alreadyCompleted) };
      })
      .catch(function (err) {
        if (softphoneHangupAlreadyFinishedMessage(err && err.message)) {
          return { alreadyCompleted: true };
        }
        throw err;
      })
      .finally(function () {
        softphoneSession.hangupInFlight = false;
      });
  }
  function applyCloudPollState(st, durationStr) {
    if (st === 'completed' || st === 'canceled' || st === 'failed' || st === 'busy' || st === 'no-answer') {
      softphoneSession.stateVerbose = st;
      softphoneStopPolling();
      softphoneSession.isCloudPstn = false;
      softphoneSession.callSid = '';
      softphoneResetRecordingState();
      var dialMode =
        String(softphoneSession.dialMode || spWorkspaceCallMode || '').trim() || 'cloud_dial';
      var elapsedSec = softphoneSession.startedAtMs
        ? Math.max(0, Math.round((Date.now() - softphoneSession.startedAtMs) / 1000))
        : parseInt(durationStr, 10) || 0;
      // Agent-first: voicemail / Silence Unknown Callers often "answers" then dies —
      // never trap the user in required wrap-up. Quick log stays optional below.
      if (dialMode === 'agent_first' || !softphoneSession.wasInCall || elapsedSec < 25) {
        softphoneSession.wasInCall = false;
        softphoneSetWrapRequired(false);
        softphoneSetCallState('ready');
        softphoneRestoreDialButtons();
        if (dialMode === 'agent_first') {
          var agentLabel =
            formatCallerIdDisplay(
              softphoneSession.agentTo || spAgentPhoneCached || '',
            ) || 'your mobile';
          softphoneSetStatus(
            'Call ended (' +
              st +
              ') on ' +
              agentLabel +
              '. Answer when it rings and press 1 to dial the lead. Quick log is optional below, or tap Call / next lead.',
            st === 'failed' || st === 'busy' || st === 'no-answer',
          );
        } else {
          softphoneSetStatus(
            'Call did not connect (' +
              st +
              '). Check caller ID in Workspace → Phone bank, then try again. Quick log is optional.',
            true,
          );
        }
        return;
      }
      // Real cloud conversation: suggest wrap-up but do not lock dialing.
      softphoneSetCallState('ended');
      softphoneSetWrapRequired(false);
      softphoneSetStatus(
        'Call ended (' + st + '). Optional: quick-log below, or tap Call / Redial.',
      );
      return;
    }
    softphoneSession.stateVerbose = st;
    if (st === 'in-progress' || st === 'inprogress' || st === 'answered') {
      softphoneClearMasterDialWatchdog();
      if (softphoneSession.isCloudPstn) {
        var connectedMode =
          String(softphoneSession.dialMode || spWorkspaceCallMode || '').trim() || 'cloud_dial';
        if (connectedMode === 'agent_first') {
          softphoneSetStatus(
            'Your phone answered — press 1 to dial the lead. If you did not pick up, voicemail may have answered (DND / spam filter). Hang up and try again after disabling that.',
          );
          // Keep a watchdog while waiting for press-1 — clearing it left UI stuck on IN-PROGRESS.
          softphoneStartMasterDialWatchdog(45000);
          if (!softphoneSession.startedAtMs) softphoneSession.startedAtMs = Date.now();
          var agentLiveSec = Math.max(
            0,
            Math.round((Date.now() - softphoneSession.startedAtMs) / 1000),
          );
          if (durationStr != null && durationStr !== '') {
            var dSec = parseInt(durationStr, 10);
            if (!isNaN(dSec)) agentLiveSec = Math.max(agentLiveSec, dSec);
          }
          // Stay on dialing until press-1 + lead connect (sustained live leg).
          softphoneSetCallState('dialing');
          softphoneStartTimer();
          if (agentLiveSec >= 40) {
            softphoneForceAbortDial(
              'Still IN-PROGRESS with no press 1 — likely voicemail answered. Hang up forced. Answer the ring and press 1, or turn off spam filter / Silence Unknown Callers.',
              { isError: true },
            );
          }
          return;
        } else {
          softphoneSetStatus('The remote end answered. No in-browser audio in cloud mode. Mute/hold are display only here.');
        }
      }
      if (durationStr != null && durationStr !== '') {
        var durationSeconds = parseInt(durationStr, 10);
        if (!isNaN(durationSeconds)) softphoneSession.startedAtMs = Date.now() - (durationSeconds * 1000);
      } else if (!softphoneSession.startedAtMs) {
        softphoneSession.startedAtMs = Date.now();
      }
      softphoneSetCallState('in_call');
    } else if (st === 'ringing' || st === 'queued' || st === 'initiated' || st === 'trying' || st === 'early') {
      if (softphoneSession.isCloudPstn) {
        var dialModeRing =
          String(softphoneSession.dialMode || spWorkspaceCallMode || '').trim() || 'cloud_dial';
        if (dialModeRing === 'agent_first') {
          var agentRingLabel =
            formatCallerIdDisplay(softphoneSession.agentTo || spAgentPhoneCached || '') ||
            'your mobile';
          softphoneSetStatus(
            'Ringing ' +
              agentRingLabel +
              ' from your workspace number — answer and press 1 to dial the lead. No audio in this tab. If it never rings: turn off DND / spam blocking, save the workspace number as a contact, then use Settings → Test ring.',
          );
        } else {
          softphoneSetStatus('Cloud leg is ringing the contact. There is no sound in this tab — the call is on the PSTN.');
        }
      } else { softphoneSetStatus('Call progressing…'); }
      softphoneSetCallState('dialing');
    } else { softphoneSetCallState('dialing'); }
    if (spCallState && durationStr && (softphoneSession.state === 'in_call' && (st === 'in-progress' || st === 'inprogress' || st === 'answered'))) {
      if (softphoneSession.isCloudPstn) {
        spCallState.textContent = 'in call · ' + String(durationStr) + 's — no tab audio (cloud PSTN)';
      } else { spCallState.textContent = 'in_call · ' + String(durationStr) + 's'; }
    }
  }
  function softphoneStatusPollOnce() {
    if (!softphoneSession.callSid) return;
    fetch('/leads/telephony/call-status?callSid=' + encodeURIComponent(softphoneSession.callSid), {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
      .then(function (r) { return readJsonReply(r); })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) return;
        var st = String(res.j.status || '').trim().toLowerCase();
        if (!st) return;
        var dur = res.j.duration != null && res.j.duration !== '' ? res.j.duration : null;
        if (res.j.to) softphoneSession.pstnTo = String(res.j.to || '');
        if (res.j.from) softphoneSession.pstnFrom = String(res.j.from || '');
        var now = Date.now();
        if (st !== softphoneSession.pstnLastStatus) {
          softphoneSession.pstnLastStatus = st;
          softphoneSession.pstnStatusSinceMs = now;
        } else if (!softphoneSession.pstnStatusSinceMs) {
          softphoneSession.pstnStatusSinceMs = now;
        }
        // Agent-first stuck at initiated/queued = phone is not ringing. Fail fast.
        var dialModeStuck =
          String(softphoneSession.dialMode || spWorkspaceCallMode || '').trim() || 'cloud_dial';
        if (
          dialModeStuck === 'agent_first' &&
          softphoneSession.isCloudPstn &&
          softphoneSession.state === 'dialing' &&
          (st === 'initiated' || st === 'queued')
        ) {
          var stuckMs = now - (softphoneSession.pstnStatusSinceMs || now);
          var toLabel =
            formatCallerIdDisplay(softphoneSession.pstnTo || softphoneSession.agentTo || '') ||
            'your mobile';
          var fromLabel =
            formatCallerIdDisplay(softphoneSession.pstnFrom || '') || 'workspace number';
          if (stuckMs >= 18000) {
            softphoneForceAbortDial(
              'Call never left “' +
                st +
                '” — SignalWire did not ring ' +
                toLabel +
                ' (from ' +
                fromLabel +
                '). Hang up already forced. Tap Test ring my phone in Settings, or confirm that cell is the handset you are holding.',
              { isError: true },
            );
            return;
          }
          if (stuckMs >= 8000) {
            softphoneSetStatus(
              'Still “' +
                st +
                '” — not ringing yet. Expecting ring on ' +
                toLabel +
                ' from ' +
                fromLabel +
                '. If nothing in 10s we cancel. Check DND / spam filter, or use Test ring in Settings.',
              true,
            );
          }
        }
        applyCloudPollState(st, dur);
      })
      .catch(function () {});
  }
  function softphoneStartPolling() {
    softphoneStopPolling();
    if (!softphoneSession.callSid) return;
    softphoneStatusPollOnce();
    softphoneSession.pollTimer = setInterval(softphoneStatusPollOnce, 2000);
  }
  function softphoneStopDialInPolling() {
    if (softphoneSession.dialInPollTimer) {
      clearInterval(softphoneSession.dialInPollTimer);
      softphoneSession.dialInPollTimer = null;
    }
  }
  function softphoneDialInPollOnce() {
    fetch('/leads/telephony/session/status', { headers: { Accept: 'application/json' } })
      .then(function (r) {
        return readJsonReply(r);
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) return;
        if (!res.j.active) {
          softphoneStopDialInPolling();
          softphoneClearMasterDialWatchdog();
          softphoneSetWrapRequired(false);
          softphoneSetCallState('ready');
          softphoneRestoreDialButtons();
          softphoneSetStatus('Dial-in window ended. Tap Call again — after deploy we ring your cell first instead.');
          return;
        }
        if (res.j.pendingDialIn) {
          var n = formatCallerIdDisplay(res.j.dialInNumber || softphoneSession.dialInNumber || '') || 'workspace number';
          if (res.j.inboundConfigured === false) {
            // Do not tell the agent to dial a number whose inbound webhook we could
            // not verify — that is the call that dies on a carrier failure message.
            softphoneSetStatus(
              'Dial-in not ready — SignalWire could not confirm the Voice webhook for ' +
                n +
                '. Fix it in Workspace → Phone settings, then tap Call again. ' +
                String(res.j.inboundError || '').slice(0, 120),
              true,
            );
            softphoneSetCallState('dialing');
            return;
          }
          softphoneSetStatus('Waiting — call ' + n + ' from your phone. We connect the lead when you dial in.');
          softphoneSetCallState('dialing');
          return;
        }
        if (res.j.callSid) {
          softphoneSession.callSid = String(res.j.callSid || '').trim();
          softphoneStopDialInPolling();
          softphoneSetCallState('in_call');
          softphoneSetStatus('Connected — dialing the lead on your phone line now.');
          softphoneStartPolling();
        }
      })
      .catch(function () {});
  }
  function softphoneStartDialInPolling() {
    softphoneStopDialInPolling();
    softphoneDialInPollOnce();
    softphoneSession.dialInPollTimer = setInterval(softphoneDialInPollOnce, 2000);
  }
  function softphoneSetWrapRequired(v) {
    softphoneSession.wrapRequired = !!v;
    // Never disable Call/VM for wrap — outcome is optional.
    if (spCall) spCall.disabled = softphoneSession.state === 'dialing';
    if (spVm) spVm.disabled = softphoneSession.state === 'dialing';
    if (v) hydrateSoftphoneLeadFromPanel();
    updateSoftphoneRedialUi();
  }
  function isSoftphoneMobileViewport() {
    return window.matchMedia('(max-width: 767px)').matches;
  }
  var LAYOUT_P = 'left,right,top,bottom,width,height,max-width,max-height,min-height,padding-top,padding-bottom'.split(
    ',',
  );
  function clearSoftphonePanelLayout() {
    if (!spPanel) return;
    LAYOUT_P.forEach(function (p) {
      spPanel.style.removeProperty(p);
    });
  }
  function applyMobileSoftphoneLayout() {
    if (!spPanel) return;
    clearSoftphonePanelLayout();
    spPanel.style.setProperty('left', '0', 'important');
    spPanel.style.setProperty('right', '0', 'important');
    spPanel.style.setProperty('top', '0', 'important');
    spPanel.style.setProperty('bottom', '0', 'important');
    spPanel.style.setProperty('width', '100%', 'important');
    spPanel.style.setProperty('height', '100dvh', 'important');
    spPanel.style.setProperty('max-width', 'none', 'important');
    spPanel.style.setProperty('max-height', 'none', 'important');
  }
  function setSoftphoneMobileBackdrop(open) {
    if (!spMobileBackdrop) return;
    if (open && isSoftphoneMobileViewport()) spMobileBackdrop.classList.remove('hidden');
    else spMobileBackdrop.classList.add('hidden');
  }
  function isLeadDetailPanelOpen() {
    var panel = document.getElementById('mobilePanel');
    return !!(panel && panel.classList.contains('open') && !panel.classList.contains('hidden'));
  }
  function syncSoftphoneStacking() {
    var modalOpen = spModal && !spModal.classList.contains('hidden');
    var stackZ = isLeadDetailPanelOpen() ? '450' : '420';
    if (spModal) {
      if (modalOpen) spModal.style.setProperty('z-index', stackZ, 'important');
      else spModal.style.removeProperty('z-index');
    }
    if (spPanel) {
      if (modalOpen) spPanel.style.setProperty('z-index', String(Number(stackZ) + 1), 'important');
      else spPanel.style.removeProperty('z-index');
    }
  }
  function watchLeadPanelForSoftphoneStacking() {
    var panel = document.getElementById('mobilePanel');
    if (!panel || panel.dataset.softphoneStackWatch === '1') return;
    panel.dataset.softphoneStackWatch = '1';
    var obs = new MutationObserver(function () {
      syncSoftphoneStacking();
      if (typeof window.__adhelloRefreshSoftphonePosition === 'function') {
        window.__adhelloRefreshSoftphonePosition();
      }
    });
    obs.observe(panel, { attributes: true, attributeFilter: ['class'] });
  }
  watchLeadPanelForSoftphoneStacking();
  function getOpenLeadSidebarWidth() {
    var panel = document.getElementById('mobilePanel');
    if (!panel || panel.classList.contains('hidden') || !panel.classList.contains('open')) return 0;
    var side = panel.querySelector(':scope > div');
    if (!side) return 0;
    var rect = side.getBoundingClientRect();
    if (!rect || !rect.width) return 0;
    return Math.max(0, Math.round(rect.width));
  }
  function applyDockRight() {
    if (!spPanel) return;
    if (isSoftphoneMobileViewport()) {
      applyMobileSoftphoneLayout();
      return;
    }
    clearSoftphonePanelLayout();
    var sidebarW = getOpenLeadSidebarWidth();
    var baseRight = 12;
    var rightPx = sidebarW > 0 ? (sidebarW + baseRight) : baseRight;
    spPanel.style.setProperty('left', 'auto', 'important');
    spPanel.style.setProperty('right', rightPx + 'px', 'important');
    spPanel.style.setProperty('top', '4.5rem', 'important');
    spPanel.style.setProperty('bottom', 'auto', 'important');
  }
  function applySoftphoneOpenPosition() {
    syncSoftphoneStacking();
    if (!spPanel) return;
    if (softphoneSession.compact) {
      applySoftphoneCompactLayout();
      return;
    }
    if (isSoftphoneMobileViewport()) {
      applyMobileSoftphoneLayout();
      return;
    }
    try {
      var raw = localStorage.getItem(SOFTPHONE_POS_KEY);
      if (!raw) {
        applyDockRight();
        return;
      }
      var s = JSON.parse(raw);
      if (s && s.dock === 'right') {
        applyDockRight();
        return;
      }
      if (s && typeof s.left === 'number' && typeof s.top === 'number') {
        clearSoftphonePanelLayout();
        spPanel.style.setProperty('left', s.left + 'px', 'important');
        spPanel.style.setProperty('top', s.top + 'px', 'important');
        spPanel.style.setProperty('right', 'auto', 'important');
        spPanel.style.setProperty('bottom', 'auto', 'important');
        return;
      }
    } catch (e) {}
    applyDockRight();
  }
  window.__adhelloIsSoftphoneOpen = function () {
    return !!(spModal && !spModal.classList.contains('hidden'));
  };
  function applySoftphoneCallOptionsPayload(j) {
    if (!j || !j.success) return;
    spRelayWebrtc = !!j.relayWebrtcAvailable;
    spSignalwireNumbers = Array.isArray(j.signalwireNumbers)
      ? j.signalwireNumbers.map(function (n) { return normalizeDial(n); }).filter(Boolean)
      : [];
    spBankNumbers = Array.isArray(j.options)
      ? j.options.map(function (n) { return normalizeDial(n); }).filter(Boolean)
      : [];
    spDefaultFrom = String(j.defaultFromNumber || '').trim();
    spActiveFrom = String(j.activeFromNumber || '').trim();
    spLeadCallerId = String(j.leadCallerId || j.activeFromNumber || '').trim();
    spAgentPhoneCached = j.agentPhone != null ? String(j.agentPhone || '').trim() : '';
    if (j.callMode) spWorkspaceCallMode = String(j.callMode).trim() || 'cloud_dial';
    window.__adhelloTelephonySnapshot = {
      ts: Date.now(),
      callMode: String(j.callMode || '').trim() || 'cloud_dial',
      agentPhone: j.agentPhone != null ? String(j.agentPhone).trim() : '',
      options: Array.isArray(j.options) ? j.options : [],
      activeFromNumber: String(j.activeFromNumber || '').trim(),
      leadCallerId: String(j.leadCallerId || '').trim(),
      defaultFromNumber: String(j.defaultFromNumber || '').trim(),
      relayWebrtcAvailable: !!j.relayWebrtcAvailable,
      signalwireNumbers: Array.isArray(j.signalwireNumbers) ? j.signalwireNumbers : [],
    };
    updateSoftphoneCallModeUi();
    if (spAgentPhone && j.agentPhone != null) {
      spAgentPhone.value = String(j.agentPhone || '').trim();
    }
    var bankOptions = spBankNumbers.length ? spBankNumbers : (Array.isArray(j.options) ? j.options : []);
    renderSoftphoneCallerIdSelect(spAgentPhoneCached, bankOptions, spLeadCallerId);
    updateSoftphoneAgentRingLine();
    if (!spFrom) return;
    var options = bankOptions;
    var active = String(j.activeFromNumber || '').trim();
    spFrom.innerHTML = '';
    var d = document.createElement('option');
    d.value = '';
    d.textContent = active || spDefaultFrom || 'Select outbound number';
    spFrom.appendChild(d);
    options.forEach(function (n) {
      var v = String(n || '').trim();
      if (!v) return;
      var opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      spFrom.appendChild(opt);
    });
    updateSoftphoneOutboundMeta();
  }

  function paintSoftphoneFromTelephonySnapshot() {
    var snap = window.__adhelloTelephonySnapshot;
    if (!snap || !snap.ts) return false;
    if (Date.now() - Number(snap.ts || 0) > 5 * 60 * 1000) return false;
    applySoftphoneCallOptionsPayload({
      success: true,
      relayWebrtcAvailable: !!snap.relayWebrtcAvailable,
      signalwireNumbers: snap.signalwireNumbers || [],
      options: snap.options || [],
      defaultFromNumber: snap.defaultFromNumber || '',
      activeFromNumber: snap.activeFromNumber || '',
      leadCallerId: snap.leadCallerId || '',
      agentPhone: snap.agentPhone || '',
      callMode: snap.callMode || 'cloud_dial',
    });
    return true;
  }

  function refreshSoftphoneCallOptions(opts) {
    opts = opts || {};
    var q = opts.repair ? '?repair=1' : '';
    return fetch('/leads/telephony/call-options' + q, { headers: { Accept: 'application/json' } })
      .then(function (r) { return readJsonReply(r); })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) return;
        applySoftphoneCallOptionsPayload(res.j);
      })
      .catch(function () {});
  }

  /** SEO/settings pages skip gcal/DM/reviews in <head>; pull them in when dialer opens. */
  var softphoneHelpersPromise = null;
  function loadScriptOnce(src) {
    return new Promise(function (resolve) {
      try {
        if (document.querySelector('script[src="' + src + '"]')) {
          resolve();
          return;
        }
      } catch (_) {
        /* ignore */
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () {
        resolve();
      };
      s.onerror = function () {
        resolve();
      };
      document.head.appendChild(s);
    });
  }
  function ensureSoftphoneHelperScripts() {
    if (softphoneHelpersPromise) return softphoneHelpersPromise;
    var ver =
      (typeof window.__ADHELLO_ASSET_VERSION__ === 'string' && window.__ADHELLO_ASSET_VERSION__) ||
      '1';
    softphoneHelpersPromise = Promise.all([
      loadScriptOnce('/js/gcal-datetime-picker.js?v=' + encodeURIComponent(ver)),
      loadScriptOnce('/js/direct-mail-queue.js?v=' + encodeURIComponent(ver)),
      loadScriptOnce('/js/review-stars.js?v=' + encodeURIComponent(ver)),
      loadScriptOnce('/js/review-freshness.js?v=' + encodeURIComponent(ver)),
    ]).catch(function () {});
    return softphoneHelpersPromise;
  }

  function openSoftphone() {
    if (!spModal) return;
    ensureSoftphoneHelperScripts();
    spModal.classList.remove('hidden');
    spModal.classList.add('pointer-events-none');
    spModal.setAttribute('aria-hidden', 'false');
    setSoftphoneMobileBackdrop(true);
    softphoneSession.isCloudPstn = false;
    applySoftphoneOpenPosition();
    softphoneSetStatus('Enter a number and place a call.');
    softphoneSession.startedAtMs = 0;
    softphoneSession.stateVerbose = '';
    softphoneSession.muted = false;
    softphoneSession.hold = false;
    softphoneSession.speaker = false;
    softphoneResetRecordingState();
    if (spMute) spMute.textContent = 'Mute';
    if (spHold) spHold.textContent = 'Hold';
    softphoneSetTimerSeconds(0);
    setSoftphoneTab('keypad');
    if (spTo) setTimeout(softphoneFocusDialInput, 80);
    // Paint caller ID / agent mobile immediately from last snapshot so open feels instant.
    paintSoftphoneFromTelephonySnapshot();
    // Defer heavy list renders so the panel paints first.
    setTimeout(function () {
      renderRecentDials();
      renderSoftphoneFocusContacts();
      renderSoftphoneCallQueue();
      ensureSoftphoneHelperScripts().then(function () {
        renderSoftphoneDirectMailQueue();
      });
    }, 0);
    softphoneSetCallState('idle');
    softphoneSetWrapRequired(false);
    updateSoftphoneWrapLeadHint();
    if (!syncSoftphoneQueueFromSelection() && !softphoneSession.focusDialQueue.length) {
      var cachedQueue = readFocusCallQueueCache();
      if (cachedQueue.length) setSoftphoneFocusDialQueue(cachedQueue);
    }
    updateSoftphoneLeadNavUi();
    updateControlToggles();
    syncNavBarCallIndicator();
    if (spCallModeSaveHint) {
      spCallModeSaveHint.textContent = spCallModeLocked ? 'Only workspace admins can change this.' : '';
    }
    updateSoftphoneCallModeUi();
    var mobileMenu = document.getElementById('mobileMenu');
    if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
      mobileMenu.classList.add('hidden', 'opacity-0', 'pointer-events-none');
    }
    refreshSoftphoneCallOptions();
    maybeAutoCompactSoftphone();
    updateSoftphoneMinimizeBtnUi();
  }
  // Warm telephony on core pages only — on SEO/settings this competed with the page load.
  (function () {
    var p = String((window.location && window.location.pathname) || '');
    var light =
      /^\/(seo-|local-seo|backlinks|business-reviews|directory|network|workspace|settings|reports|analytics)/.test(p) ||
      p === '/seo-qa' ||
      p.indexOf('/seo-qa') === 0 ||
      p === '/directory' ||
      p.indexOf('/directory') === 0 ||
      p === '/reports' ||
      p.indexOf('/reports') === 0 ||
      p === '/analytics' ||
      p.indexOf('/analytics') === 0;
    if (light) return;
    setTimeout(function () {
      refreshSoftphoneCallOptions();
    }, 1200);
  })();
  function setSoftphoneDialNumber(num) {
    spTo = document.getElementById('softphoneToNumber');
    if (!spTo) return;
    spTo.value = String(num || '');
    try {
      spTo.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (e) {}
    updateSoftphoneCalleeDisplay();
  }
  /** Fill Dial number, open softphone; optional auto-dial + lead context. Exposed for leads click-to-dial.
   * On phones, use the device dialer instead of the in-browser softphone. */
  function openSoftphoneWithDial(raw, opts) {
    opts = opts && typeof opts === 'object' ? opts : {};
    var to = normalizeDial(String(raw || ''));
    if (!to) return false;
    if (isSoftphoneMobileViewport() && !opts.forceSoftphone) {
      window.location.href = 'tel:' + to;
      return true;
    }
    var nextLeadKey = opts.leadKey ? String(opts.leadKey).trim() : '';
    if (
      nextLeadKey &&
      softphoneSession.wrapRequired &&
      softphoneSession.state === 'ended' &&
      nextLeadKey !== String(softphoneSession.leadKey || '').trim()
    ) {
      softphoneSetWrapRequired(false);
      softphoneSetCallState('ready');
    }
    softphoneSession.leadKey = nextLeadKey;
    softphoneSession.leadTitle = opts.title ? String(opts.title).trim() : '';
    if (!softphoneSession.leadTitle && softphoneSession.leadKey) {
      softphoneSession.leadTitle = resolveSoftphoneLeadTitle(softphoneSession.leadKey, to);
    }
    updateSoftphoneWrapLeadHint();
    var smsPanelOpen = document.getElementById('softphoneTabSms');
    if (smsPanelOpen && !smsPanelOpen.classList.contains('hidden')) {
      loadSoftphoneSmsTemplates();
    }
    // Don't block dial on panel hydrate — fetch in background.
    if (!opts.autoDial) hydrateSoftphoneLeadFromPanel();
    else setTimeout(hydrateSoftphoneLeadFromPanel, 0);
    setSoftphoneDialNumber(to);
    if (opts.leadKey && !isSoftphoneMobileViewport()) {
      applyDockRight();
    }
    openSoftphone();
    syncSoftphoneStacking();
    if (typeof window.__adhelloRefreshSoftphonePosition === 'function') {
      window.__adhelloRefreshSoftphonePosition();
    }
    maybeAutoCompactSoftphone();
    setTimeout(function () {
      syncSoftphoneStacking();
      spTo = document.getElementById('softphoneToNumber');
      if (!spTo) return;
      if (spTo.value !== to) setSoftphoneDialNumber(to);
      try {
        softphoneFocusDialInput();
        if (spTo && !spTo.hasAttribute('readonly')) {
          try { spTo.select(); } catch (_) {}
        }
      } catch (e) {}
    }, 40);
    if (opts.autoDial) {
      // Dial immediately — previous 220ms delay made Focus→Call feel broken.
      softphoneSetStatus('Starting call…');
      runSoftphoneAction('call');
    }
    return true;
  }
  function adhelloPipelinePhoneClick(btn, ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (!btn) return false;
    var raw = btn.getAttribute('data-phone') || (btn.dataset && btn.dataset.phone) || '';
    var labelEl = btn.querySelector ? btn.querySelector('.lead-contact-phone-label') : null;
    if ((!raw || raw === 'N/A') && labelEl) raw = String(labelEl.textContent || '').trim();
    var row = btn.closest ? btn.closest('.result-row') : null;
    if ((!raw || raw === 'N/A') && row && row.dataset && row.dataset.phone) {
      raw = String(row.dataset.phone).trim();
    }
    if (!raw || raw === 'N/A') return false;
    var lk = btn.getAttribute('data-lead-key') || (btn.dataset && btn.dataset.leadKey) || '';
    if (!lk && row && row.dataset && row.dataset.leadKey) lk = String(row.dataset.leadKey).trim();
    var opts = {
      leadKey: lk,
      title: row ? softphoneQueueRowTitle(row) : '',
    };
    if (btn.closest && btn.closest('#prospectLeadsTable')) opts.autoDial = false;
    return openSoftphoneWithDial(raw, opts);
  }
  window.__adhelloOpenSoftphoneWithDial = openSoftphoneWithDial;
  window.__adhelloSetSoftphoneFocusQueue = function (items, activeKey) {
    setSoftphoneFocusDialQueue(items);
    var key = String(activeKey || '').trim();
    if (key) {
      var q = softphoneSession.focusDialQueue || [];
      for (var i = 0; i < q.length; i++) {
        if (String(q[i].key || '').trim() === key) {
          softphoneSession.focusDialIndex = i;
          break;
        }
      }
    }
    updateSoftphoneLeadNavUi();
  };
  window.__adhelloPipelinePhoneClick = adhelloPipelinePhoneClick;
  window.__adhelloSoftphoneDialNow = function () {
    runSoftphoneAction('call');
  };
  window.__adhelloRefreshSoftphonePosition = applySoftphoneOpenPosition;
  window.__adhelloFocusSoftphone = function () {
    if (!spModal || spModal.classList.contains('hidden')) {
      openSoftphone();
      return;
    }
    syncSoftphoneStacking();
    applySoftphoneOpenPosition();
    if (spTo) {
      softphoneFocusDialInput();
    }
  };
  window.__adhelloSoftphoneHangup = function () {
    if (spHangup) spHangup.click();
  };
  window.__adhelloSoftphoneRedial = function () {
    softphoneRedialSameNumber();
  };
  window.__adhelloSoftphoneRunAction = function (action) {
    var a = String(action || 'call').trim().toLowerCase();
    runSoftphoneAction(a === 'voicemail_drop' ? 'voicemail_drop' : 'call');
  };
  window.__adhelloSoftphoneDropVmNext = function () {
    if (spVmNow) {
      spVmNow.click();
      return true;
    }
    runSoftphoneAction('voicemail_drop');
    return true;
  };
  window.__adhelloSoftphoneGetSession = function () {
    return {
      state: String(softphoneSession.state || 'idle'),
      wrapRequired: !!softphoneSession.wrapRequired,
      leadKey: String(softphoneSession.leadKey || ''),
      number: String(softphoneSession.activeNumber || ''),
    };
  };
  // Desktop convenience: any tel: link opens AdHello softphone prefilled.
  document.addEventListener('click', function (e) {
    var a = e && e.target && e.target.closest ? e.target.closest('a[href^="tel:"]') : null;
    if (!a) return;
    if (window.matchMedia && window.matchMedia('(max-width: 767px)').matches) return;
    var href = String(a.getAttribute('href') || '');
    var raw = href.replace(/^tel:/i, '').trim();
    if (!raw) return;
    if (typeof window.__adhelloOpenSoftphoneWithDial !== 'function') return;
    if (!window.__adhelloOpenSoftphoneWithDial(raw)) return;
    e.preventDefault();
  });
  function closeSoftphone() {
    if (!spModal) return;
    setSoftphoneMobileBackdrop(false);
    setSoftphoneCompact(false);
    spModal.classList.add('hidden');
    spModal.setAttribute('aria-hidden', 'true');
    syncSoftphoneStacking();
    softphoneSession.leadKey = '';
    softphoneSession.leadTitle = '';
    syncSoftphoneBookmarkEnabled();
    paintSoftphoneBookmark(false);
    if (spCalleeName) {
      spCalleeName.textContent = '';
      spCalleeName.classList.add('hidden');
    }
    softphoneStopPolling();
    softphoneStopTimer();
    softphoneDestroyWebrtc();
    syncNavBarCallIndicator();
  }
  function startCloudSoftphoneDial(to, action, opts) {
    softphoneResetRecordingState();
    var fromNumber =
      normalizeDial(spLeadCallerId || '') ||
      normalizeDial((spFrom && spFrom.value) || '') ||
      normalizeDial(spActiveFrom || '') ||
      normalizeDial(spDefaultFrom || '');
    var agentCell = normalizeDial(spAgentPhoneCached || (spAgentPhone && spAgentPhone.value) || '');
    if (agentCell && fromNumber === agentCell) {
      return Promise.reject(
        new Error('Caller ID is set to your personal cell. Pick a workspace SignalWire number under Caller ID in the dialer.'),
      );
    }
    if (
      fromNumber &&
      Array.isArray(spSignalwireNumbers) &&
      spSignalwireNumbers.length &&
      spSignalwireNumbers.indexOf(fromNumber) === -1
    ) {
      return Promise.reject(
        new Error(
          'Caller ID ' +
            (formatCallerIdDisplay(fromNumber) || fromNumber) +
            ' is not in this SignalWire project. Pick a purchased workspace number under Caller ID in the dialer.',
        ),
      );
    }
    var body = { to: to, action: action };
    if (opts && opts.forceCloudVoicemail) body.forceCloudVoicemail = true;
    if (softphoneSession.leadKey) body.leadKey = softphoneSession.leadKey;
    if (fromNumber) {
      body.leadCallerId = fromNumber;
      body.fromNumber = fromNumber;
    }
    softphoneSession.isCloudPstn = false;
    if (String(spWorkspaceCallMode || '').trim() === 'agent_first' && action === 'call') {
      softphoneSetStatus(
        'Placing call to your mobile (' +
          (formatCallerIdDisplay(agentCell) || 'agent cell') +
          ') from ' +
          (formatCallerIdDisplay(fromNumber) || 'workspace number') +
          '…',
      );
    } else {
      softphoneSetStatus('Connecting call…');
    }
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var abortTimer = null;
    if (controller) {
      abortTimer = setTimeout(function () {
        try {
          controller.abort();
        } catch (_) {}
      }, 45000);
    }
    return fetch('/leads/telephony/dial', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined,
    })
      .then(function (r) {
        return readJsonReply(r);
      })
      .catch(function (err) {
        if (err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || '')))) {
          throw new Error(
            'Call setup timed out contacting the server. Check SignalWire / Render, then Hang up and try again.',
          );
        }
        throw err;
      })
      .finally(function () {
        if (abortTimer) clearTimeout(abortTimer);
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) throw new Error((res.j && res.j.error) || 'Call failed.');
        if (res.j.dialMode === 'browser_device' && res.j.phone) {
          softphoneSession.dialMode = 'browser_device';
          softphoneSession.isCloudPstn = false;
          softphoneSession.callSid = '';
          softphoneSession.deviceHandoffPending = true;
          softphoneSession.deviceHandoffAt = Date.now();
          softphoneSession.deviceHandoffHiddenAt = 0;
          softphoneStopPolling();
          softphoneSetCallState('in_call');
          softphoneSetStatus(
            'Opened on your phone. When you hang up, return here — we mark the call done automatically, or tap Call done.',
          );
          window.location.href = 'tel:' + String(res.j.phone).replace(/[^\d+]/g, '');
          addRecentDial(to, {
            title: softphoneSession.leadTitle,
            leadKey: softphoneSession.leadKey,
          });
          if (res.j.lead && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(
              new CustomEvent('adhello-telephony-lead-updated', { detail: { lead: res.j.lead } })
            );
          }
          return;
        }
        if (res.j.lead && typeof window.dispatchEvent === 'function') {
          window.dispatchEvent(
            new CustomEvent('adhello-telephony-lead-updated', { detail: { lead: res.j.lead } })
          );
        }
        if (res.j.lead && res.j.lead.title) {
          softphoneSession.leadTitle = String(res.j.lead.title).trim();
          updateSoftphoneCalleeDisplay();
        }
        softphoneSession.isCloudPstn = true;
        softphoneSession.callSid = String((res.j && res.j.callSid) || '').trim();
        softphoneSession.dialMode = String((res.j && res.j.dialMode) || '').trim();
        softphoneSession.agentTo = String((res.j && res.j.agentPhone) || spAgentPhoneCached || '').trim();
        softphoneSession.startedAtMs = 0;
        addRecentDial(to, {
          title: softphoneSession.leadTitle,
          leadKey: softphoneSession.leadKey,
        });
        if (res.j.queued) {
          softphoneSetCallState('dialing');
          softphoneSetStatus(
            'Queued on your live agent session — stay on the line; next lead dials when the current one ends. Hang up to end the session and re-ring your phone on the next call.',
          );
          if (softphoneSession.callSid) softphoneStartPolling();
          return;
        }
        if (res.j.dialMode === 'agent_dial_in') {
          softphoneSession.dialMode = 'agent_dial_in';
          softphoneSession.isCloudPstn = true;
          softphoneSession.callSid = '';
          softphoneSession.dialInNumber = String(res.j.dialInNumber || '').trim();
          softphoneSession.agentTo = String((res.j && res.j.agentPhone) || spAgentPhoneCached || '').trim();
          softphoneSession.startedAtMs = 0;
          softphoneClearMasterDialWatchdog();
          // Dial-in waits for the agent to call the DID (server pending window ~5 min)
          softphoneStartMasterDialWatchdog(5 * 60 * 1000);
          softphoneSetCallState('dialing');
          var dialInLabel = formatCallerIdDisplay(softphoneSession.dialInNumber) || softphoneSession.dialInNumber || 'workspace number';
          softphoneSetStatus(
            'Waiting for you to dial ' +
              dialInLabel +
              ' from your cell now (within ~30s). Server is warming — dial quickly so SignalWire does not time out.',
          );
          try {
            if (navigator.clipboard && softphoneSession.dialInNumber) {
              navigator.clipboard.writeText(String(softphoneSession.dialInNumber));
            }
          } catch (_) {}
          try {
            if (softphoneSession.dialInNumber) {
              window.open('tel:' + String(softphoneSession.dialInNumber).replace(/[^\d+]/g, ''), '_self');
            }
          } catch (_) {}
          softphoneStartDialInPolling();
          if (res.j.inboundConfigured === false && res.j.inboundError) {
            softphoneSetStatus(
              'Almost ready — set SignalWire number Voice URL to AdHello inbound webhook. ' +
                String(res.j.inboundError).slice(0, 160),
              true,
            );
          }
          return;
        }
        softphoneSetCallState('dialing');
        if (!softphoneSession.callSid) {
          softphoneSetStatus('No call id returned. Check the server, SignalWire credentials, and that BASE_URL is reachable for webhooks.', true);
          softphoneSetCallState('idle');
          softphoneSession.isCloudPstn = false;
          return;
        }
        softphoneClearMasterDialWatchdog();
        softphoneSession.pstnStatusSinceMs = Date.now();
        softphoneSession.pstnLastStatus = '';
        softphoneSession.pstnTo = softphoneSession.agentTo || '';
        softphoneSession.pstnFrom = '';
        // Agent-first must ring quickly; don't sit on INITIATED for 90s.
        softphoneStartMasterDialWatchdog(
          res.j.dialMode === 'agent_first' ? 40000 : 90000,
        );
        softphoneStartPolling();
        if (!softphoneSession.startedAtMs) {
          softphoneSession.startedAtMs = Date.now();
          softphoneStartTimer();
        }
        if (action === 'voicemail_drop') {
          softphoneSetStatus('Voicemail drop started (outbound to their line only — not played in this browser).');
        } else if (res.j.dialMode === 'agent_first') {
          var ringLabel =
            formatCallerIdDisplay(softphoneSession.agentTo || spAgentPhoneCached || '') ||
            'your mobile';
          softphoneSetStatus(
            'Ringing you first on ' +
              ringLabel +
              ' — answer and press 1 to dial the lead. Audio is on your phone; this tab is only a remote. If it stays on INITIATED with no ring: Settings → Test ring, turn off DND/spam filter, save the workspace number as a contact.',
          );
        } else {
          softphoneSetStatus(
            'Cloud call started (PSTN only — no audio in this tab). For headset audio here, confirm SIGNALWIRE_SPACE_URL on Render and that Settings shows “Cloud + browser audio”.',
            true,
          );
        }
      });
  }
  function tryWebrtcSoftphone(to, opts) {
    opts = opts || {};
    softphoneResetRecordingState();
    var fromPick = (spFrom && spFrom.value) || spDefaultFrom;
    var q =
      '/leads/telephony/webrtc-token?fromNumber=' +
      encodeURIComponent(String(fromPick || '')) +
      '&expires_in=30';
    var callerErr = softphoneCallerWebrtcError(fromPick);
    if (callerErr) {
      softphoneSetStatus(callerErr, true);
      return Promise.resolve(false);
    }
    return ensureSoftphoneMicPermission()
      .catch(function (err) {
        var msg = softphoneMicBlockedMessage(err);
        softphoneSetStatus(msg, true);
        setSoftphoneMicStatus(msg, true);
        throw err;
      })
      .then(function () {
        return fetch(q, { headers: { Accept: 'application/json' } })
          .then(function (r) { return readJsonReply(r); });
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) {
          var apiErr = (res.j && res.j.error) || 'WebRTC token unavailable';
          if (res.j && Array.isArray(res.j.signalwireNumbers) && res.j.signalwireNumbers.length) {
            spSignalwireNumbers = res.j.signalwireNumbers.map(function (n) {
              return normalizeDial(n);
            }).filter(Boolean);
          }
          softphoneSetStatus(apiErr, true);
          return false;
        }
        return loadRelayScript().then(function () { return res.j; });
      })
      .then(function (tok) {
        if (tok === false) return false;
        if (!tok || !tok.token || !tok.projectId || !tok.host) return false;
        if (typeof window.Relay === 'undefined') return false;
        var Relay = window.Relay;
        softphoneDestroyWebrtc();
        var fromNum = normalizeDial(tok.fromNumber) || normalizeDial(fromPick);
        if (!fromNum) return false;
        var remoteTarget = 'softphoneRemoteAudio';
        var skipDeviceIds = !!opts.skipDeviceIds;
        return softphoneRelayMicIdForDial(skipDeviceIds).then(function (micId) {
          var clientOpts = {
            project: tok.projectId,
            token: tok.token,
            host: tok.host,
            remoteElement: remoteTarget,
          };
          if (!skipDeviceIds && micId) clientOpts.micId = micId;
          if (!skipDeviceIds && spPreferredSpeakerId) clientOpts.speakerId = spPreferredSpeakerId;
          var client = new Relay(clientOpts);
          softphoneSession.relayClient = client;
          var callOpts = {
            destinationNumber: to,
            callerNumber: fromNum,
            remoteCallerName: 'Outbound',
            remoteCallerNumber: '',
            callerName: 'AdHello',
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
            remoteElement: remoteTarget,
            onNotification: webrtcOnNotification,
          };
          if (!skipDeviceIds && micId) callOpts.micId = micId;
          if (!skipDeviceIds && spPreferredSpeakerId) callOpts.speakerId = spPreferredSpeakerId;
          try {
            client.on('signalwire.notification', function (notification) {
              if (!notification || notification.type !== 'userMediaError') return;
              var mediaErr = notification.error || notification;
              console.error('[Softphone] userMediaError:', mediaErr);
              softphoneSetStatus(softphoneMicBlockedMessage(mediaErr), true);
            });
          } catch (_) {}
          return withSoftphoneTimeout(client.connect(), 8000, 'SignalWire connect')
            .then(function () {
              return withSoftphoneTimeout(waitForRelayReady(client, 8000), 9000, 'SignalWire session ready');
            })
            .then(function () {
              return applySoftphoneAudioOutput(true).then(function () {
                return client.newCall(callOpts);
              });
            })
            .then(function (call) {
              softphoneSession.relayCall = call;
              softphoneSession.webrtc = true;
              softphoneSession.callSid = '';
              softphoneStopPolling();
              webrtcAttachCallHandlers(call);
              webrtcStartDialWatchdog({ phase: opts.skipDeviceIds ? 2 : 1 });
              addRecentDial(to, {
                title: softphoneSession.leadTitle,
                leadKey: softphoneSession.leadKey,
              });
              softphoneSetCallState('dialing');
              var deviceHint = skipDeviceIds
                ? 'Using default mic and speakers.'
                : 'Using your selected mic and speakers.';
              softphoneSetStatus('Connecting via browser audio. ' + deviceHint);
              softphoneSession.isCloudPstn = false;
              return true;
            });
        });
      })
      .catch(function (err) {
        if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
          return false;
        }
        var msg = (err && err.message) || 'WebRTC call failed.';
        softphoneSetStatus(msg, true);
        return false;
      });
  }
  function runSoftphoneAction(action) {
    if (!spTo) return;
    var to = normalizeDial(spTo.value || '');
    if (!to) {
      softphoneSetStatus('Enter a number first.', true);
      return;
    }
    if (String(spWorkspaceCallMode || '').trim() === 'agent_first' && action === 'call') {
      var agentReady = normalizeDial(spAgentPhoneCached || (spAgentPhone && spAgentPhone.value) || '');
      if (!agentReady) {
        softphoneSetStatus(
          'Set Your mobile (agent) in Settings first. Agent first rings your cell — answer and we dial the lead.',
          true,
        );
        updateSoftphoneAgentRingLine();
        if (spAgentRingFixBtn) spAgentRingFixBtn.classList.remove('hidden');
        openSoftphoneSettingsTab();
        if (spAgentPhone) {
          try {
            spAgentPhone.focus();
          } catch (_) {}
        }
        return;
      }
      if (spBankNumbers && spBankNumbers.indexOf(agentReady) !== -1) {
        softphoneSetStatus(
          'Your mobile is set to a workspace Phone bank number. Use your personal cell instead — bank numbers are caller ID only.',
          true,
        );
        openSoftphoneSettingsTab();
        return;
      }
    }
    spTo.value = to;
    var btn = action === 'voicemail_drop' ? spVm : spCall;
    var originalHtml = btn ? btn.innerHTML : '';
    if (action === 'voicemail_drop') softphoneSession.vmBtnHtml = originalHtml;
    else softphoneSession.callBtnHtml = originalHtml;
    if (btn) { btn.disabled = true; btn.innerHTML = action === 'voicemail_drop' ? 'Dropping…' : 'Dialing…'; }
    softphoneSession.stateVerbose = '';
    softphoneSession.webrtcSkipDeviceRetry = false;
    softphoneSession.webrtcCloudFallback = false;
    softphoneSession.wasInCall = false;
    softphoneSession.audioPrimed = false;
    softphoneSession.dialMode = '';
    softphoneSession.agentTo = '';
    clearSoftphoneRemoteAudioWatchdog();
    showSoftphoneEnableAudioBtn(false);
    softphoneResetRecordingState();
    softphoneSession.startedAtMs = 0;
    softphoneSetTimerSeconds(0);
    softphoneSetCallState('dialing');
    softphoneSession.activeNumber = to;
    softphoneStartMasterDialWatchdog(
      String(spWorkspaceCallMode || '').trim() === 'agent_first' ? 35000 : 20000,
    );
    if (String(spWorkspaceCallMode || '').trim() === 'agent_first' && action === 'call') {
      softphoneSetStatus('Starting agent-first call — ringing your mobile next…');
    } else {
      softphoneSetStatus(action === 'voicemail_drop' ? 'Starting voicemail drop…' : 'Starting call…');
    }
    var p;
    var tryWebrtc =
      action === 'call' &&
      spRelayWebrtc &&
      spWorkspaceCallMode === 'cloud_dial';
    if (tryWebrtc) {
      softphoneSetStatus('Preparing browser audio…');
      p = withSoftphoneTimeout(
        primeSoftphoneAudioPlayback()
          .catch(function () {
            return false;
          })
          .then(function () {
            softphoneSetStatus('Checking microphone…');
            return refreshSoftphoneAudioDevices({ requestPermission: true }).catch(function () {
              return refreshSoftphoneAudioDevices({ requestPermission: false });
            });
          })
          .then(function () {
            softphoneSetStatus('Connecting SignalWire browser audio…');
            return tryWebrtcSoftphone(to);
          }),
        14000,
        'Browser audio dial',
      )
        .catch(function (err) {
          console.warn('[Softphone] WebRTC dial aborted:', err && err.message ? err.message : err);
          return false;
        })
        .then(function (ok) {
          if (ok) return;
          if (spMicStatus && /microphone blocked|not support/i.test(String(spMicStatus.textContent || ''))) {
            throw new Error(String(spMicStatus.textContent || 'Microphone access is required for browser audio.'));
          }
          return softphoneWebrtcFallbackToCloud(
            to,
            'Browser audio did not connect.',
          );
        });
    } else if (action === 'call' && spWorkspaceCallMode === 'cloud_dial' && !spRelayWebrtc) {
      p = softphoneWebrtcFallbackToCloud(
        to,
        'Browser audio unavailable on server.',
      );
    } else {
      p = startCloudSoftphoneDial(to, action, action === 'voicemail_drop' ? { forceCloudVoicemail: true } : null);
    }
    if (!p || typeof p.then !== 'function') p = Promise.resolve();
    p.catch(function (err) {
      softphoneForceAbortDial((err && err.message) || 'Call failed.', { isError: true });
      var failMsg = (err && err.message) || 'Call failed.';
      if (/phone number bank|mobile number|agent-first|agent first|telephony is not configured|signalwire/i.test(String(failMsg))) {
        failMsg +=
          ' Tip: use “Guided setup” under Call routing mode in this dialer for a checklist that matches your mode.';
        softphoneSetStatus(failMsg, true);
      }
    })
      .finally(function () {
        if (softphoneSession.dialWatchdog && softphoneSession.state !== 'dialing') {
          clearTimeout(softphoneSession.dialWatchdog);
          softphoneSession.dialWatchdog = null;
        }
        if (btn) {
          btn.disabled = softphoneSession.state === 'dialing';
          if (softphoneSession.state !== 'dialing') {
            btn.innerHTML = originalHtml;
            if (action === 'voicemail_drop') softphoneSession.vmBtnHtml = '';
            else softphoneSession.callBtnHtml = '';
          }
        }
      });
  }
  var callRoutingWalkthroughSoftphoneBtn = document.getElementById('callRoutingWalkthroughSoftphoneBtn');
  if (callRoutingWalkthroughSoftphoneBtn && typeof window.openCallRoutingWalkthrough === 'function') {
    callRoutingWalkthroughSoftphoneBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      window.openCallRoutingWalkthrough(spWorkspaceCallMode || 'cloud_dial');
    });
  }
  if (spOpen) spOpen.addEventListener('click', openSoftphone);
  if (navCallBtn) navCallBtn.addEventListener('click', openSoftphone);
  if (spOpenMobile) spOpenMobile.addEventListener('click', openSoftphone);
  if (spClose) spClose.addEventListener('click', closeSoftphone);
  if (spClose) spClose.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  if (spMobileBackdrop) {
    spMobileBackdrop.addEventListener('click', function (e) {
      e.preventDefault();
      closeSoftphone();
    });
  }
  var softphoneLayoutResizeT;
  window.addEventListener('resize', function () {
    clearTimeout(softphoneLayoutResizeT);
    softphoneLayoutResizeT = setTimeout(function () {
      if (spModal && !spModal.classList.contains('hidden')) {
        setSoftphoneMobileBackdrop(true);
        applySoftphoneOpenPosition();
      }
    }, 120);
  });
  if (spDockRight) {
    spDockRight.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      applyDockRight();
      try { localStorage.setItem(SOFTPHONE_POS_KEY, JSON.stringify({ dock: 'right' })); } catch (e2) {}
    });
  }

  var SOFTPHONE_TAB_KEY = 'adhelloSoftphoneTab';
  var spBackspace = document.getElementById('softphoneBackspaceBtn');
  var spBookmark = document.getElementById('softphoneBookmarkBtn');
  var softphoneFollowupPicker = null;
  var spMinimize = document.getElementById('softphoneMinimizeBtn');
  var spCompactExpand = document.getElementById('softphoneCompactExpand');
  var spCompactHangup = document.getElementById('softphoneCompactHangup');
  var spOpenAddLead = document.getElementById('softphoneOpenAddLead');
  var spQueueList = document.getElementById('softphoneQueueList');
  var spQueueMeta = document.getElementById('softphoneQueueMeta');
  var spContactsList = document.getElementById('softphoneContactsList');
  var spContactsMeta = document.getElementById('softphoneContactsMeta');
  var spSmsTemplateSelect = document.getElementById('softphoneSmsTemplateSelect');
  var spSmsBody = document.getElementById('softphoneSmsBody');
  var spSmsSendBtn = document.getElementById('softphoneSmsSendBtn');
  var spSmsStatus = document.getElementById('softphoneSmsStatus');
  var spSmsMeta = document.getElementById('softphoneSmsMeta');
  var spSmsCount = document.getElementById('softphoneSmsCount');
  var spSmsRouteHint = document.getElementById('softphoneSmsRouteHint');
  var softphoneSmsOptions = [];
  var softphoneSmsLoadToken = 0;

  function softphoneQueueRowTitle(row) {
    if (!row || !row.dataset) return 'Lead';
    return String(row.dataset.title || row.dataset.company || '').trim() || 'Lead';
  }

  function softphoneQueueRowKey(row) {
    if (!row || !row.dataset) return '';
    return String(row.dataset.leadKey || '').trim();
  }

  function softphoneQueueReadPhone(row) {
    if (typeof window.__readPipelineRowDisplayPhone === 'function') {
      return String(window.__readPipelineRowDisplayPhone(row) || '').trim();
    }
    if (!row || !row.dataset) return '';
    var p = String(row.dataset.phone || '').trim();
    return p && p !== 'N/A' && p !== '—' ? p : '';
  }

  function softphoneQueuePhoneValid(phone) {
    var p = String(phone || '').trim();
    return p && p !== 'N/A' && p !== '—';
  }

  function normalizeFocusQueueKey(key) {
    return String(key || '').trim().replace(/^lead:/i, '');
  }

  function parseFocusQueueEntriesFromDom() {
    var el = document.getElementById('focus-queue-json');
    if (!el) return [];
    var queue;
    try {
      queue = JSON.parse(el.textContent || '[]');
    } catch (_) {
      return [];
    }
    if (!Array.isArray(queue) || !queue.length) return [];

    var keyList = [];
    try {
      var params = new URLSearchParams(window.location.search);
      var rawKeys = params.get('keys') || '';
      if (rawKeys) {
        rawKeys.split(',').forEach(function (part) {
          var k = normalizeFocusQueueKey(part);
          if (k) keyList.push(k);
        });
      }
      if (!keyList.length) {
        var stored = sessionStorage.getItem('adhello_focus_selected_keys');
        if (stored) {
          var parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            parsed.forEach(function (part) {
              var k = normalizeFocusQueueKey(part);
              if (k) keyList.push(k);
            });
          }
        }
      }
    } catch (_) {}

    if (keyList.length) {
      var order = {};
      keyList.forEach(function (k, i) {
        order[k] = i;
      });
      queue = queue
        .filter(function (item) {
          return Object.prototype.hasOwnProperty.call(order, normalizeFocusQueueKey(item && item.key));
        })
        .sort(function (a, b) {
          return (
            (order[normalizeFocusQueueKey(a.key)] || 0) - (order[normalizeFocusQueueKey(b.key)] || 0)
          );
        });
    }

    return queue
      .filter(function (item) {
        return softphoneQueuePhoneValid(item && item.phone);
      })
      .map(function (item) {
        return {
          key: normalizeFocusQueueKey(item.key),
          title: String(item.title || 'Lead').trim(),
          phone: String(item.phone || '').trim(),
        };
      });
  }

  /**
   * Who owns the keypad lead navigator: '' = focus queue, 'selection' = checked table rows,
   * 'custom' = a list handed over by a page (e.g. an Opportunities stage).
   */
  var softphoneQueueSource = '';

  function selectedLeadsDialQueue() {
    var rows =
      typeof window.__getSelectedLeadRowsForBulk === 'function'
        ? window.__getSelectedLeadRowsForBulk() || []
        : [];
    if (!rows.length) {
      rows = Array.prototype.slice
        .call(document.querySelectorAll('input.lead-checkbox:checked'))
        .map(function (cb) {
          return cb.closest('tr.result-row');
        })
        .filter(Boolean);
    }
    var seen = {};
    return rows
      .map(function (row) {
        return normalizeFocusQueueContact({
          key: softphoneQueueRowKey(row),
          title: softphoneQueueRowTitle(row),
          phone: softphoneQueueReadPhone(row),
        });
      })
      .filter(function (item) {
        if (!item) return false;
        var id = item.key || item.phone;
        if (seen[id]) return false;
        seen[id] = true;
        return true;
      });
  }

  /** Point the keypad lead navigator at the checked leads; falls back to the focus queue when cleared. */
  function syncSoftphoneQueueFromSelection() {
    if (softphoneSession.state === 'dialing' || softphoneSession.state === 'in_call') {
      return !!softphoneQueueSource;
    }
    // Large select-all keeps keys in memory only — rebuilding a 1k+ dial queue freezes the tab.
    if (typeof window.__bulkFolderWideIsHeavy === 'function' && window.__bulkFolderWideIsHeavy()) {
      return !!softphoneQueueSource;
    }
    var selected = selectedLeadsDialQueue();
    var prevQ = softphoneSession.focusDialQueue || [];
    var prevItem = prevQ[softphoneSession.focusDialIndex || 0];
    var prevKey = prevItem ? prevItem.key : '';
    if (!selected.length) {
      if (softphoneQueueSource === 'custom') return true;
      if (softphoneQueueSource === 'selection') {
        softphoneQueueSource = '';
        softphoneSession.focusDialIndex = 0;
        setSoftphoneFocusDialQueue(readFocusCallQueueCache());
      }
      return false;
    }
    softphoneQueueSource = 'selection';
    var nextIdx = 0;
    for (var i = 0; i < selected.length; i++) {
      if (prevKey && selected[i].key === prevKey) {
        nextIdx = i;
        break;
      }
    }
    softphoneSession.focusDialIndex = nextIdx;
    setSoftphoneFocusDialQueue(selected);
    var modalOpen = spModal && !spModal.classList.contains('hidden');
    var dialEmpty = !spTo || !String(spTo.value || '').trim();
    if (modalOpen && dialEmpty && !softphoneSession.wrapRequired) {
      loadSoftphoneFocusLeadAtIndex(nextIdx);
    }
    return true;
  }
  window.__adhelloSyncSoftphoneQueueFromSelection = syncSoftphoneQueueFromSelection;

  /**
   * Open the dialer with a list of { key, title, phone } and load `startKey` (or the first
   * callable lead) on the keypad. Returns how many leads in the list have a usable phone.
   */
  function callQueueInSoftphone(items, startKey, source) {
    var queue = (items || []).map(normalizeFocusQueueContact).filter(Boolean);
    if (!queue.length) return 0;
    var wantKey = normalizeFocusQueueKey(startKey);
    var start = 0;
    for (var i = 0; wantKey && i < queue.length; i++) {
      if (normalizeFocusQueueKey(queue[i].key) === wantKey) {
        start = i;
        break;
      }
    }
    var inCall = softphoneSession.state === 'dialing' || softphoneSession.state === 'in_call';
    if (!spModal || spModal.classList.contains('hidden')) openSoftphone();
    if (inCall) {
      softphoneSetStatus('End the current call, then try again to load the next leads.', true);
      return queue.length;
    }
    softphoneClearWrapForLeadAdvance();
    softphoneQueueSource = source || 'custom';
    softphoneSession.focusDialIndex = start;
    setSoftphoneFocusDialQueue(queue);
    loadSoftphoneFocusLeadAtIndex(start);
    setSoftphoneTab('keypad');
    syncSoftphoneStacking();
    return queue.length;
  }
  window.__adhelloCallQueueInSoftphone = function (items, startKey) {
    return callQueueInSoftphone(items, startKey, 'custom');
  };

  /** Bulk bar "Softphone": open the in-page dialer on the first checked lead. Returns callable count. */
  window.__adhelloCallSelectedInSoftphone = function () {
    return callQueueInSoftphone(selectedLeadsDialQueue(), '', 'selection');
  };

  function collectSoftphoneQueueEntries() {
    var entries = [];
    var seen = new Set();
    var fromFocus = false;
    var pipelineRows = 0;

    function add(entry, origin) {
      if (!entry || !softphoneQueuePhoneValid(entry.phone)) return;
      var dial = normalizeDial(entry.phone) || String(entry.phone || '').trim();
      if (!dial) return;
      var dedupe = (entry.key || '') + '|' + dial;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);
      entries.push({
        key: String(entry.key || '').trim(),
        title: String(entry.title || 'Lead').trim(),
        phone: dial,
      });
      if (origin === 'focus') fromFocus = true;
    }

    var focusLeads =
      typeof window.__getFocusCallQueueLeads === 'function'
        ? window.__getFocusCallQueueLeads()
        : parseFocusQueueEntriesFromDom();
    (focusLeads || []).forEach(function (item) {
      add(item, 'focus');
    });

    if (typeof window.__getSelectedLeadRowsForBulk === 'function') {
      (window.__getSelectedLeadRowsForBulk() || []).forEach(function (row) {
        pipelineRows += 1;
        add(
          {
            key: softphoneQueueRowKey(row),
            title: softphoneQueueRowTitle(row),
            phone: softphoneQueueReadPhone(row),
          },
          'pipeline',
        );
      });
    }
    if (typeof window.__getActiveLeadPanelRow === 'function') {
      var panelRow = window.__getActiveLeadPanelRow();
      if (panelRow) {
        pipelineRows += 1;
        add(
          {
            key: softphoneQueueRowKey(panelRow),
            title: softphoneQueueRowTitle(panelRow),
            phone: softphoneQueueReadPhone(panelRow),
          },
          'pipeline',
        );
      }
    }

    return { entries: entries, fromFocus: fromFocus, pipelineRows: pipelineRows };
  }

  function renderSoftphoneCallQueue() {
    if (!spQueueList) return;
    var collected = collectSoftphoneQueueEntries();
    var callable = collected.entries || [];
    spQueueList.innerHTML = '';
    if (spQueueMeta) {
      if (!callable.length) {
        if (collected.fromFocus || document.getElementById('focus-queue-json')) {
          spQueueMeta.textContent =
            'Your focus session has no callable phone numbers on file.';
        } else if (collected.pipelineRows > 0) {
          spQueueMeta.textContent = 'Selected leads have no phone numbers on file.';
        } else {
          spQueueMeta.textContent =
            'Select leads in the pipeline (checkboxes), open Money mode, or open a lead — callable numbers appear here.';
        }
      } else if (collected.fromFocus) {
        spQueueMeta.textContent =
          callable.length +
          ' lead' +
          (callable.length === 1 ? '' : 's') +
          ' ready to dial from your focus session.';
      } else {
        spQueueMeta.textContent =
          callable.length +
          ' lead' +
          (callable.length === 1 ? '' : 's') +
          ' ready to dial from your pipeline selection.';
      }
    }
    if (!callable.length) {
      spQueueList.innerHTML = '<p class="text-xs text-slate-500">No callable leads in your current selection.</p>';
      return;
    }
    var normalized = callable.map(function (item, idx) {
      return {
        key: item.key,
        title: item.title,
        phone: item.phone,
        city: '',
        state: '',
        pipelineLabel: '',
        queueIndex: idx,
      };
    });
    paintSoftphoneContactRows(
      spQueueList,
      normalized,
      'softphone-queue-fill hover:text-brand-yellow',
      'softphone-queue-call',
    );
  }
  window.__renderSoftphoneCallQueue = renderSoftphoneCallQueue;

  /** Manual SMS always opens the phone Messages app. GHL is only for auto text-back / bulk. */
  function softphoneUsesDeviceSms() {
    return true;
  }

  function softphoneSmsDialPhone() {
    return normalizeDial(softphoneSession.activeNumber || (spTo ? spTo.value : '') || '');
  }

  function updateSoftphoneSmsCount() {
    if (!spSmsCount || !spSmsBody) return;
    spSmsCount.textContent = String((spSmsBody.value || '').length);
  }

  function updateSoftphoneSmsRouteHint() {
    if (!spSmsRouteHint && !spSmsMeta) return;
    if (spSmsRouteHint) {
      spSmsRouteHint.textContent = 'Phone Messages · copy + open SMS app';
    }
    if (spSmsMeta) {
      spSmsMeta.textContent =
        'Send copies the text and opens Messages on this phone. GHL is only used for auto missed-call text-back and replies on that same channel.';
    }
  }

  function setSoftphoneSmsStatus(msg, isError) {
    if (!spSmsStatus) return;
    spSmsStatus.textContent = String(msg || '');
    spSmsStatus.classList.toggle('text-red-600', !!isError);
    spSmsStatus.classList.toggle('dark:text-red-400', !!isError);
    spSmsStatus.classList.toggle('text-slate-500', !isError);
    spSmsStatus.classList.toggle('dark:text-slate-400', !isError);
  }

  function softphoneFillSmsSelect(options) {
    softphoneSmsOptions = Array.isArray(options) ? options.slice() : [];
    if (!spSmsTemplateSelect) return;
    spSmsTemplateSelect.innerHTML = '';
    if (!softphoneSmsOptions.length) {
      var empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'No templates — type your own';
      spSmsTemplateSelect.appendChild(empty);
      return;
    }
    softphoneSmsOptions.forEach(function (opt, idx) {
      var o = document.createElement('option');
      o.value = String(idx);
      o.textContent = String((opt && opt.label) || 'Template') || 'Template';
      spSmsTemplateSelect.appendChild(o);
    });
  }

  function softphoneApplySmsTemplateIndex(idx) {
    var opt = softphoneSmsOptions[idx];
    if (!spSmsBody || !opt) return;
    spSmsBody.value = String(opt.text || '');
    updateSoftphoneSmsCount();
  }

  function softphoneBuiltinSmsTemplates() {
    return [
      { id: 'blank', label: 'Blank — type your own', text: '' },
      {
        id: 'short-bump',
        label: 'Short bump',
        text: 'Hi — quick note from our team. Open to a short chat this week about growing your local leads?',
      },
      {
        id: 'follow-up',
        label: 'Call follow-up',
        text: 'Hi, following up from my call earlier. Happy to send a 1-pager — want me to text it over?',
      },
    ];
  }

  function softphoneNormalizeSmsOptions(list) {
    var options = Array.isArray(list) ? list.slice() : [];
    options = options
      .map(function (o) {
        if (!o) return null;
        return {
          id: String(o.id || ''),
          label: String(o.label || 'SMS'),
          text: String(o.text || ''),
        };
      })
      .filter(Boolean);
    if (!options.length) return softphoneBuiltinSmsTemplates();
    if (!options.some(function (o) { return o.id === 'blank'; })) {
      options.unshift({ id: 'blank', label: 'Blank — type your own', text: '' });
    }
    return options;
  }

  function softphoneSmsOptionsFromLibraryPayload(data) {
    var options = [{ id: 'blank', label: 'Blank — type your own', text: '' }];
    if (data && typeof data === 'object') {
      var library = data.library || data.scripts || {};
      var keys = Array.isArray(data.offerKeys) ? data.offerKeys : Object.keys(library);
      keys.forEach(function (k) {
        var entry = library[k] || {};
        var smsText =
          String(entry.sms || '').trim() ||
          String((entry.channels && (entry.channels.text || entry.channels.sms)) || '').trim() ||
          String(entry.opening || '').trim();
        if (!smsText) return;
        options.push({
          id: 'sms:' + k,
          label: String(entry.label || k) + ' — SMS',
          text: smsText,
        });
      });
    }
    // Always include usable defaults so the dropdown never looks empty.
    softphoneBuiltinSmsTemplates().forEach(function (opt) {
      if (!opt || opt.id === 'blank') return;
      if (options.some(function (o) { return o.id === opt.id; })) return;
      options.push(opt);
    });
    return options;
  }

  function softphoneFetchJson(url) {
    return fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(
      function (res) {
        return res.text().then(function (raw) {
          var data = {};
          if (raw) {
            try {
              data = JSON.parse(raw);
            } catch (_) {
              data = {};
            }
          }
          return { ok: res.ok, status: res.status, data: data || {} };
        });
      },
    );
  }

  function softphonePaintSmsOptions(options, statusMsg, isError) {
    var list = softphoneNormalizeSmsOptions(options);
    softphoneFillSmsSelect(list);
    var preferIdx = 0;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].id !== 'blank' && String(list[i].text || '').trim()) {
        preferIdx = i;
        break;
      }
    }
    if (spSmsTemplateSelect) spSmsTemplateSelect.value = String(preferIdx);
    softphoneApplySmsTemplateIndex(preferIdx);
    if (statusMsg) setSoftphoneSmsStatus(statusMsg, !!isError);
    else setSoftphoneSmsStatus('');
  }

  function loadSoftphoneSmsTemplates() {
    updateSoftphoneSmsRouteHint();
    var leadKey = String(softphoneSession.leadKey || '').trim().replace(/^lead:/i, '');
    var token = ++softphoneSmsLoadToken;
    if (spSmsTemplateSelect) {
      spSmsTemplateSelect.innerHTML = '<option value="">Loading templates…</option>';
    }
    setSoftphoneSmsStatus('Loading templates…');

    var primaryUrl = leadKey
      ? '/leads/' + encodeURIComponent(leadKey) + '/sms-script-options'
      : '/leads/outreach-library';

    return softphoneFetchJson(primaryUrl)
      .then(function (result) {
        if (token !== softphoneSmsLoadToken) return null;
        if (leadKey && result.ok && Array.isArray(result.data.options)) {
          softphonePaintSmsOptions(result.data.options);
          return true;
        }
        if (!leadKey && result.ok) {
          softphonePaintSmsOptions(
            softphoneSmsOptionsFromLibraryPayload(result.data),
            'No lead linked — workspace SMS templates. Dial a lead for personalized copy.',
          );
          return true;
        }
        // Lead-specific call failed (404/500) — fall back to workspace library.
        return softphoneFetchJson('/leads/outreach-library').then(function (libResult) {
          if (token !== softphoneSmsLoadToken) return null;
          if (libResult && libResult.ok) {
            softphonePaintSmsOptions(
              softphoneSmsOptionsFromLibraryPayload(libResult.data),
              leadKey
                ? 'Using workspace SMS templates (lead templates unavailable).'
                : '',
            );
            return true;
          }
          softphonePaintSmsOptions(
            softphoneBuiltinSmsTemplates(),
            'Could not load workspace templates — showing defaults. Type your own if needed.',
            true,
          );
          return false;
        });
      })
      .catch(function () {
        if (token !== softphoneSmsLoadToken) return;
        softphonePaintSmsOptions(
          softphoneBuiltinSmsTemplates(),
          'Could not load templates. Type a message and send.',
          true,
        );
      });
  }

  function softphoneCopyText(text) {
    var value = String(text || '');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).catch(function () {
        return false;
      });
    }
    return Promise.resolve(false);
  }

  function softphoneOpenDeviceSmsApp(phone, body) {
    var digits = String(phone || '').replace(/[^\d+]/g, '');
    if (!digits) return Promise.reject(new Error('No phone number to text.'));
    var text = String(body || '');
    return softphoneCopyText(text).then(function () {
      var ua = String(navigator.userAgent || '');
      var isIOS = /iPhone|iPad|iPod/i.test(ua);
      var href = isIOS
        ? 'sms:' + encodeURIComponent(digits) + '&body=' + encodeURIComponent(text)
        : 'sms:' + encodeURIComponent(digits) + '?body=' + encodeURIComponent(text);
      window.location.href = href;
      return true;
    });
  }
  window.__openDeviceSmsApp = softphoneOpenDeviceSmsApp;

  function softphoneSendSmsViaGhl(leadKey, body, phone) {
    var payload = { body: body, provider: 'ghl' };
    if (phone) payload.to = phone;
    return fetch('/leads/' + encodeURIComponent(leadKey) + '/sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data.success) {
          throw new Error((data && data.error) || 'SMS failed (' + res.status + ')');
        }
        return data;
      });
    });
  }

  function softphoneSendSmsFromTab() {
    var body = String((spSmsBody && spSmsBody.value) || '').trim();
    if (!body) {
      setSoftphoneSmsStatus('Add a message before sending.', true);
      return;
    }
    var phone = softphoneSmsDialPhone();
    if (!phone) {
      setSoftphoneSmsStatus('Enter or load a phone number on the keypad first.', true);
      return;
    }
    var leadKey = String(softphoneSession.leadKey || '').trim().replace(/^lead:/i, '');
    var device = softphoneUsesDeviceSms();
    if (spSmsSendBtn) {
      spSmsSendBtn.disabled = true;
      spSmsSendBtn.textContent = device ? 'Opening…' : 'Sending…';
    }
    setSoftphoneSmsStatus(device ? 'Copying text and opening Messages…' : 'Sending via Go High Level…');
    var done = device
      ? softphoneOpenDeviceSmsApp(phone, body).then(function () {
          setSoftphoneSmsStatus('Messages opened — draft copied. Paste if the body is blank.');
          softphoneSetStatus('SMS draft opened on your device.');
          if (typeof window.showAppToast === 'function') {
            window.showAppToast('Text copied · Messages opened', { variant: 'success' });
          }
        })
      : (function () {
          if (!leadKey) {
            return Promise.reject(
              new Error('Load a saved lead to send via GHL, or switch Call routing to My device dialer.'),
            );
          }
          return softphoneSendSmsViaGhl(leadKey, body, phone).then(function (data) {
            var label =
              (data && data.providerLabel) ||
              (data && data.provider === 'ghl' ? 'Go High Level' : 'SMS');
            setSoftphoneSmsStatus('Sent via ' + label + '.');
            softphoneSetStatus('SMS sent via ' + label + '.');
            if (typeof window.showAppToast === 'function') {
              window.showAppToast('SMS sent via ' + label, { variant: 'success' });
            }
          });
        })();
    Promise.resolve(done)
      .catch(function (err) {
        setSoftphoneSmsStatus((err && err.message) || 'Could not send SMS.', true);
      })
      .finally(function () {
        if (spSmsSendBtn) {
          spSmsSendBtn.disabled = false;
          spSmsSendBtn.textContent = 'Send SMS';
        }
      });
  }

  if (spSmsTemplateSelect) {
    spSmsTemplateSelect.addEventListener('change', function () {
      var idx = parseInt(spSmsTemplateSelect.value, 10);
      if (!Number.isFinite(idx)) return;
      softphoneApplySmsTemplateIndex(idx);
      setSoftphoneSmsStatus('');
    });
  }
  if (spSmsBody) {
    spSmsBody.addEventListener('input', updateSoftphoneSmsCount);
  }
  if (spSmsSendBtn) {
    spSmsSendBtn.addEventListener('click', function () {
      softphoneSendSmsFromTab();
    });
  }

  var spDirectMailList = document.getElementById('softphoneDirectMailList');
  var spDirectMailMeta = document.getElementById('softphoneDirectMailMeta');
  var spDirectMailAddBtn = document.getElementById('softphoneDirectMailAddBtn');
  var spDirectMailAddStatus = document.getElementById('softphoneDirectMailAddStatus');
  var spDirectMailSendLink = document.getElementById('softphoneDirectMailSendLink');
  var spDirectMailFolderLink = document.getElementById('softphoneDirectMailFolderLink');
  var spDirectMailRecentList = document.getElementById('softphoneDirectMailRecentList');
  var spDirectMailSaveSelectedBtn = document.getElementById('softphoneDirectMailSaveSelectedBtn');
  var spDirectMailSelectAllBtn = document.getElementById('softphoneDirectMailSelectAllBtn');
  var spDirectMailClearSelBtn = document.getElementById('softphoneDirectMailClearSelBtn');

  window.__getSoftphoneActiveLead = function () {
    var key = String(softphoneSession.leadKey || '').trim();
    var title = String(softphoneSession.leadTitle || '').trim();
    var phone = normalizeDial(softphoneSession.activeNumber || (spTo ? spTo.value : '') || '');
    if (!key && phone) {
      key = resolveSoftphoneLeadKeyForPhone(phone, title) || '';
    }
    if (!title && key) title = resolveSoftphoneLeadTitle(key, phone);
    return {
      key: key,
      title: title,
      phone: phone,
    };
  };
  window.__resolveLeadKeyForPhone = function (phone, title) {
    return resolveSoftphoneLeadKeyForPhone(phone, title) || '';
  };

  function setSoftphoneDirectMailAddStatus(msg, isError) {
    if (!spDirectMailAddStatus) return;
    spDirectMailAddStatus.textContent = String(msg || '');
    spDirectMailAddStatus.classList.toggle('text-red-600', !!isError);
    spDirectMailAddStatus.classList.toggle('dark:text-red-400', !!isError);
    spDirectMailAddStatus.classList.toggle('text-slate-500', !isError);
    spDirectMailAddStatus.classList.toggle('dark:text-slate-400', !isError);
  }

  function softphoneDirectMailQueuedKeySet() {
    var set = Object.create(null);
    var keys =
      typeof window.__directMailSessionKeys === 'function' ? window.__directMailSessionKeys() : [];
    keys.forEach(function (k) {
      var n = String(k || '')
        .trim()
        .replace(/^lead:/i, '');
      if (n) set[n] = true;
      if (k) set[String(k).trim()] = true;
    });
    return set;
  }

  function softphoneDirectMailSelectedKeys() {
    if (!spDirectMailRecentList) return [];
    var boxes = spDirectMailRecentList.querySelectorAll(
      'input.softphone-dm-recent-check:checked[data-lead-key]',
    );
    var out = [];
    var seen = Object.create(null);
    boxes.forEach(function (box) {
      var k = String(box.getAttribute('data-lead-key') || '').trim();
      if (!k || seen[k]) return;
      seen[k] = true;
      out.push(k);
    });
    return out;
  }

  function updateSoftphoneDirectMailSaveSelectedUi() {
    if (!spDirectMailSaveSelectedBtn) return;
    var keys = softphoneDirectMailSelectedKeys();
    spDirectMailSaveSelectedBtn.disabled = !keys.length;
    spDirectMailSaveSelectedBtn.textContent = keys.length
      ? 'Save ' + keys.length + ' selected to Direct Mail'
      : 'Save selected to Direct Mail';
  }

  function buildSoftphoneDirectMailRecentRow(item, queuedSet) {
    var row = document.createElement('label');
    row.className =
      'flex items-start gap-2.5 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/85 dark:bg-slate-800/70 px-3 py-2.5 cursor-pointer';
    var leadKey = String(item.leadKey || item.key || '').trim();
    var title = String(item.title || '').trim() || 'Unknown business';
    var phone = String(item.number || item.phone || '').trim();
    var normKey = leadKey.replace(/^lead:/i, '');
    var already = !!(queuedSet[leadKey] || (normKey && queuedSet[normKey]));
    var check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'softphone-dm-recent-check mt-1 rounded border-slate-300 text-violet-600 focus:ring-violet-500';
    if (leadKey) {
      check.setAttribute('data-lead-key', leadKey);
      check.disabled = already;
      check.checked = already;
    } else {
      check.disabled = true;
      check.title = 'No saved lead linked to this number';
    }
    var body = document.createElement('div');
    body.className = 'min-w-0 flex-1';
    var titleEl = document.createElement('p');
    titleEl.className = 'text-sm font-semibold text-slate-800 dark:text-white truncate';
    titleEl.textContent = title;
    body.appendChild(titleEl);
    if (phone) {
      var phoneEl = document.createElement('p');
      phoneEl.className = 'text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate mt-0.5';
      phoneEl.textContent = formatCallerIdDisplay(phone) || phone;
      body.appendChild(phoneEl);
    }
    if (!leadKey) {
      var warn = document.createElement('p');
      warn.className = 'text-[10px] text-amber-600 dark:text-amber-300 mt-0.5';
      warn.textContent = 'Not linked to a pipeline lead — dial from Contacts to tag';
      body.appendChild(warn);
    } else if (already) {
      var queued = document.createElement('p');
      queued.className = 'text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-300 mt-0.5';
      queued.textContent = 'Already queued';
      body.appendChild(queued);
    }
    row.appendChild(check);
    row.appendChild(body);
    return row;
  }

  function renderSoftphoneDirectMailRecentPicker(queuedSet) {
    if (!spDirectMailRecentList) return;
    var list = getRecentDials();
    hydrateSoftphoneContactTitles(list, function (enriched) {
      if (!spDirectMailRecentList) return;
      var changed = enriched.some(function (e, i) {
        return (e.title && list[i] && !list[i].title) || (e.leadKey && list[i] && !list[i].leadKey);
      });
      if (changed) saveRecentDials(enriched);
      spDirectMailRecentList.innerHTML = '';
      if (!enriched.length) {
        spDirectMailRecentList.innerHTML =
          '<p class="text-xs text-slate-500">No session dials yet. Call leads first, then select them here.</p>';
        updateSoftphoneDirectMailSaveSelectedUi();
        return;
      }
      enriched.forEach(function (item) {
        spDirectMailRecentList.appendChild(buildSoftphoneDirectMailRecentRow(item, queuedSet || {}));
      });
      updateSoftphoneDirectMailSaveSelectedUi();
    });
  }

  function buildSoftphoneDirectMailRow(item) {
    var row = document.createElement('div');
    row.className =
      'flex items-start justify-between gap-2 rounded-2xl border border-slate-200/80 dark:border-white/10 bg-white/85 dark:bg-slate-800/70 px-3 py-2.5';
    var left = document.createElement('div');
    left.className = 'min-w-0 flex-1';
    var titleEl = document.createElement('p');
    titleEl.className = 'text-sm font-semibold text-slate-800 dark:text-white truncate';
    titleEl.textContent = String(item.title || 'Lead').trim();
    left.appendChild(titleEl);
    var addrParts = [item.address, item.city, item.state].filter(function (p) {
      return String(p || '').trim() && String(p) !== 'N/A';
    });
    if (addrParts.length) {
      var addrEl = document.createElement('p');
      addrEl.className = 'text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5';
      addrEl.textContent = addrParts.join(', ');
      left.appendChild(addrEl);
    } else {
      var warnEl = document.createElement('p');
      warnEl.className = 'text-[11px] text-amber-600 dark:text-amber-300 mt-0.5';
      warnEl.textContent = 'No mailable address on file';
      left.appendChild(warnEl);
    }
    var badge = document.createElement('span');
    badge.className =
      'inline-block mt-1 text-[9px] font-black uppercase tracking-wider rounded-md px-1.5 py-0.5 ' +
      (item.mailable
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300');
    badge.textContent = item.mailable ? 'Ready to mail' : 'Needs address';
    left.appendChild(badge);
    var removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className =
      'softphone-direct-mail-remove flex-shrink-0 text-[10px] font-bold uppercase tracking-wide rounded-xl border border-slate-200 dark:border-white/15 text-slate-500 dark:text-slate-300 px-2.5 py-1.5 hover:border-rose-400/50 hover:text-rose-600';
    removeBtn.setAttribute('data-lead-key', String(item.key || '').trim());
    removeBtn.textContent = 'Remove';
    row.appendChild(left);
    row.appendChild(removeBtn);
    return row;
  }

  function softphoneDirectMailTabOpen() {
    var mailPanel = document.getElementById('softphoneTabDirectMail');
    return !!(mailPanel && !mailPanel.classList.contains('hidden'));
  }

  var spDirectMailRefreshInFlight = null;

  function renderSoftphoneDirectMailQueue() {
    if (!spDirectMailList && !spDirectMailRecentList) return;
    paintSoftphoneDirectMailQueue();
    if (typeof window.__refreshDirectMailQueueFromServer !== 'function') return;
    if (spDirectMailRefreshInFlight) return;
    spDirectMailRefreshInFlight = window
      .__refreshDirectMailQueueFromServer()
      .then(function () {
        paintSoftphoneDirectMailQueue();
      })
      .catch(function () {
        /* keep session-only list if server fetch fails */
      })
      .then(function () {
        spDirectMailRefreshInFlight = null;
      });
  }

  function paintSoftphoneDirectMailQueue() {
    if (!spDirectMailList && !spDirectMailRecentList) return;
    (function () {
      var session =
        typeof window.__readDirectMailSession === 'function' ? window.__readDirectMailSession() : [];
      var keys =
        typeof window.__directMailSessionKeys === 'function' ? window.__directMailSessionKeys() : [];
      var queuedSet = softphoneDirectMailQueuedKeySet();
      if (spDirectMailMeta) {
        if (!session.length) {
          spDirectMailMeta.textContent =
            'Add the lead on the keypad, or multi-select session dials below and save for Direct Mail.';
        } else {
          spDirectMailMeta.textContent =
            session.length +
            ' lead' +
            (session.length === 1 ? '' : 's') +
            ' tagged for direct mail this session.';
        }
      }
      if (spDirectMailSendLink && typeof window.__buildDirectMailSelectionUrl === 'function') {
        spDirectMailSendLink.href = keys.length
          ? window.__buildDirectMailSelectionUrl(keys)
          : '/direct-mail';
      }
      if (spDirectMailFolderLink && typeof window.__buildDirectMailFolderUrl === 'function') {
        spDirectMailFolderLink.href = window.__buildDirectMailFolderUrl('');
      }
      if (spDirectMailList) {
        spDirectMailList.innerHTML = '';
        if (!session.length) {
          spDirectMailList.innerHTML =
            '<p class="text-xs text-slate-500">Nothing queued yet.</p>';
        } else {
          session.forEach(function (item) {
            spDirectMailList.appendChild(buildSoftphoneDirectMailRow(item));
          });
        }
      }
      if (softphoneDirectMailTabOpen()) renderSoftphoneDirectMailRecentPicker(queuedSet);
      if (typeof window.__updateDirectMailNavBadge === 'function') window.__updateDirectMailNavBadge();
    })();
  }
  // direct-mail-queue.js calls this after every session write (including server refreshes),
  // so it must only repaint — fetching here looped refresh → write → render forever.
  window.__renderSoftphoneDirectMailQueue = function () {
    if (softphoneDirectMailTabOpen()) paintSoftphoneDirectMailQueue();
  };

  function setSoftphoneTab(tab) {
    var name = String(tab || 'keypad');
    if (name === 'queue') name = 'sms';
    document.querySelectorAll('.softphone-tab-panel').forEach(function (panel) {
      panel.classList.toggle('hidden', panel.getAttribute('data-tab') !== name);
    });
    document.querySelectorAll('.softphone-nav-btn').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === name;
      btn.classList.toggle('softphone-nav-btn--active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var spSettingsBtn = document.getElementById('softphoneSettingsBtn');
    if (spSettingsBtn) spSettingsBtn.classList.toggle('softphone-chrome-btn--active', name === 'settings');
    try { localStorage.setItem(SOFTPHONE_TAB_KEY, name); } catch (_) {}
    if (name === 'recents') renderRecentDials();
    if (name === 'contacts') renderSoftphoneFocusContacts();
    if (name === 'settings') {
      updateSoftphoneSettingsPanels();
      refreshSoftphoneAudioDevices({ requestPermission: false }).catch(function () {});
      refreshSoftphoneWebrtcDiagnostics();
    }
    if (name === 'sms') {
      updateSoftphoneSmsRouteHint();
      loadSoftphoneSmsTemplates();
    }
    if (name === 'direct_mail') renderSoftphoneDirectMailQueue();
    if (name === 'keypad' && spTo) setTimeout(softphoneFocusDialInput, 60);
    if (name === 'keypad') {
      setTimeout(function () {
        updateSoftphoneScrollHint();
        softphoneScheduleKeypadFit();
      }, 80);
    }
  }
  window.__adhelloSoftphoneSetTab = setSoftphoneTab;

  if (spKeypadScroll) {
    spKeypadScroll.addEventListener('scroll', updateSoftphoneScrollHint, { passive: true });
  }
  if (spScrollHint && spQuickLogBar) {
    spScrollHint.addEventListener('click', function () {
      softphoneScrollKeypadTo(spQuickLogBar);
    });
  }
  window.addEventListener('resize', function () {
    updateSoftphoneScrollHint();
    softphoneScheduleKeypadFit();
  });

  document.querySelectorAll('.softphone-nav-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      setSoftphoneTab(btn.getAttribute('data-tab') || 'keypad');
    });
  });

  document.addEventListener('change', function (e) {
    if (!e.target || !e.target.matches('input.lead-checkbox, input.row-checkbox')) return;
    var mailPanel = document.getElementById('softphoneTabDirectMail');
    if (mailPanel && !mailPanel.classList.contains('hidden')) renderSoftphoneDirectMailQueue();
  });

  if (spDirectMailAddBtn) {
    spDirectMailAddBtn.addEventListener('click', function () {
      if (typeof window.__addCurrentLeadToDirectMailQueue !== 'function') {
        var msg = 'Direct Mail helpers did not load. Hard-refresh the page and try again.';
        softphoneSetStatus(msg, true);
        setSoftphoneDirectMailAddStatus(msg, true);
        return;
      }
      var active =
        typeof window.__getSoftphoneActiveLead === 'function'
          ? window.__getSoftphoneActiveLead()
          : null;
      var label = (active && active.title) || 'current lead';
      var prev = spDirectMailAddBtn.textContent;
      spDirectMailAddBtn.disabled = true;
      spDirectMailAddBtn.textContent = 'Saving…';
      setSoftphoneDirectMailAddStatus('Adding ' + label + '…');
      window
        .__addCurrentLeadToDirectMailQueue({ softphoneOnly: true })
        .then(function (data) {
          var n = data && data.added != null ? data.added : 0;
          var msg =
            n > 0
              ? 'Added ' + label + ' to Direct Mail.'
              : label + ' is already in the Direct Mail queue.';
          softphoneSetStatus(msg, false);
          setSoftphoneDirectMailAddStatus(msg, false);
          if (typeof window.showAppToast === 'function') {
            window.showAppToast(msg, { variant: 'success' });
          }
          renderSoftphoneDirectMailQueue();
        })
        .catch(function (err) {
          var errMsg = (err && err.message) || 'Could not queue for direct mail.';
          softphoneSetStatus(errMsg, true);
          setSoftphoneDirectMailAddStatus(errMsg, true);
          if (typeof window.showAppToast === 'function') {
            window.showAppToast(errMsg, { variant: 'error' });
          }
        })
        .finally(function () {
          spDirectMailAddBtn.disabled = false;
          spDirectMailAddBtn.textContent = prev;
        });
    });
  }

  if (spDirectMailRecentList) {
    spDirectMailRecentList.addEventListener('change', function (e) {
      if (!e.target || !e.target.classList.contains('softphone-dm-recent-check')) return;
      updateSoftphoneDirectMailSaveSelectedUi();
    });
  }

  if (spDirectMailSelectAllBtn) {
    spDirectMailSelectAllBtn.addEventListener('click', function () {
      if (!spDirectMailRecentList) return;
      spDirectMailRecentList
        .querySelectorAll('input.softphone-dm-recent-check:not(:disabled)')
        .forEach(function (box) {
          box.checked = true;
        });
      updateSoftphoneDirectMailSaveSelectedUi();
    });
  }

  if (spDirectMailClearSelBtn) {
    spDirectMailClearSelBtn.addEventListener('click', function () {
      if (!spDirectMailRecentList) return;
      spDirectMailRecentList
        .querySelectorAll('input.softphone-dm-recent-check:not(:disabled)')
        .forEach(function (box) {
          box.checked = false;
        });
      updateSoftphoneDirectMailSaveSelectedUi();
    });
  }

  if (spDirectMailSaveSelectedBtn) {
    spDirectMailSaveSelectedBtn.addEventListener('click', function () {
      var keys = softphoneDirectMailSelectedKeys();
      if (!keys.length) {
        setSoftphoneDirectMailAddStatus('Select at least one session dial with a linked lead.', true);
        return;
      }
      var addFn =
        typeof window.__addLeadKeysToDirectMailQueue === 'function'
          ? window.__addLeadKeysToDirectMailQueue
          : window.__addLeadsToDirectMailQueue;
      if (typeof addFn !== 'function') {
        setSoftphoneDirectMailAddStatus(
          'Direct Mail helpers did not load. Hard-refresh the page and try again.',
          true,
        );
        return;
      }
      var prev = spDirectMailSaveSelectedBtn.textContent;
      spDirectMailSaveSelectedBtn.disabled = true;
      spDirectMailSaveSelectedBtn.textContent = 'Saving…';
      setSoftphoneDirectMailAddStatus('Saving ' + keys.length + ' lead' + (keys.length === 1 ? '' : 's') + '…');
      addFn(keys)
        .then(function (data) {
          var n = data && data.added != null ? data.added : keys.length;
          var msg =
            'Saved ' +
            n +
            ' lead' +
            (n === 1 ? '' : 's') +
            ' to Direct Mail.';
          softphoneSetStatus(msg, false);
          setSoftphoneDirectMailAddStatus(msg, false);
          if (typeof window.showAppToast === 'function') {
            window.showAppToast(msg, { variant: 'success' });
          }
          renderSoftphoneDirectMailQueue();
        })
        .catch(function (err) {
          var errMsg = (err && err.message) || 'Could not save selected leads.';
          softphoneSetStatus(errMsg, true);
          setSoftphoneDirectMailAddStatus(errMsg, true);
          if (typeof window.showAppToast === 'function') {
            window.showAppToast(errMsg, { variant: 'error' });
          }
        })
        .finally(function () {
          spDirectMailSaveSelectedBtn.textContent = prev;
          updateSoftphoneDirectMailSaveSelectedUi();
        });
    });
  }

  if (spDirectMailList) {
    spDirectMailList.addEventListener('click', function (e) {
      var removeBtn = e.target.closest('.softphone-direct-mail-remove');
      if (!removeBtn) return;
      var key = String(removeBtn.getAttribute('data-lead-key') || '').trim();
      if (!key) return;
      if (typeof window.__readDirectMailSession === 'function') {
        var session = window.__readDirectMailSession().filter(function (item) {
          var k = String(item && item.key || '').trim();
          return k !== key && k.replace(/^lead:/i, '') !== key.replace(/^lead:/i, '');
        });
        try {
          sessionStorage.setItem('adhello_dm_call_queue', JSON.stringify(session));
        } catch (_) {
          /* ignore */
        }
      }
      renderSoftphoneDirectMailQueue();
      softphoneSetStatus('Removed from session queue (lead stays in Direct Mail folder).');
    });
  }

  if (spBackspace && spTo) {
    spBackspace.addEventListener('click', function () {
      spTo.value = String(spTo.value || '').slice(0, -1);
      if (!String(spTo.value || '').trim()) {
        softphoneSession.leadKey = '';
        softphoneSession.leadTitle = '';
        clearSoftphoneBizReview();
        syncSoftphoneBookmarkEnabled();
        paintSoftphoneBookmark(false);
      }
      updateSoftphoneCalleeDisplay();
      if (!spTo.hasAttribute('readonly')) spTo.focus();
    });
  }
  if (spTo) {
    function softphoneConfigureDialInput() {
      var mobile = typeof isSoftphoneMobileViewport === 'function'
        ? isSoftphoneMobileViewport()
        : window.matchMedia('(max-width: 767px)').matches;
      if (mobile) {
        spTo.setAttribute('readonly', 'readonly');
        spTo.setAttribute('inputmode', 'none');
        spTo.setAttribute('autocomplete', 'off');
      } else {
        spTo.removeAttribute('readonly');
        spTo.setAttribute('inputmode', 'tel');
        spTo.setAttribute('autocomplete', 'tel');
      }
    }
    softphoneConfigureDialInput();
    window.addEventListener('resize', softphoneConfigureDialInput);
    spTo.addEventListener('focus', function () {
      // Custom keypad owns dialing on phones — never open the OS number pad.
      if (spTo.hasAttribute('readonly') || spTo.getAttribute('inputmode') === 'none') {
        try { spTo.blur(); } catch (_) {}
      }
    });
    spTo.addEventListener('paste', function (e) {
      var text = '';
      try {
        text = (e.clipboardData || window.clipboardData).getData('text') || '';
      } catch (_) {
        text = '';
      }
      if (!text) return;
      e.preventDefault();
      var digits = String(text).replace(/[^\d+*#]/g, '');
      if (!digits) return;
      spTo.value = digits;
      try {
        spTo.dispatchEvent(new Event('input', { bubbles: true }));
      } catch (_) {}
      updateSoftphoneCalleeDisplay();
    });
    spTo.addEventListener('input', function () {
      if (!String(spTo.value || '').trim()) {
        softphoneSession.leadKey = '';
        softphoneSession.leadTitle = '';
        softphoneSession.leadAddress = '';
        clearSoftphoneBizReview();
        syncSoftphoneBookmarkEnabled();
        paintSoftphoneBookmark(false);
      } else if (!softphoneSession.leadKey) {
        softphoneSession.leadTitle = resolveSoftphoneLeadTitle('', spTo.value);
      }
      updateSoftphoneCalleeDisplay();
    });
  }

  if (spCallerIdSelect) {
    spCallerIdSelect.addEventListener('change', function () {
      var raw = String(spCallerIdSelect.value || '').trim();
      var mode = String(spWorkspaceCallMode || '').trim();
      if (
        raw === '__set_mobile__' ||
        raw === '__change_mobile__' ||
        (mode === 'browser_device' && !normalizeDial(spAgentPhoneCached || ''))
      ) {
        setSoftphoneCallerIdMobileWrapVisible(true);
        if (spCallerIdMobile) {
          if (raw === '__change_mobile__' && normalizeDial(spAgentPhoneCached || '')) {
            spCallerIdMobile.value = normalizeDial(spAgentPhoneCached);
          }
          try {
            spCallerIdMobile.focus();
          } catch (_) {}
        }
        softphoneSetStatus(
          raw === '__change_mobile__'
            ? 'Update the phone number you call with, then Save.'
            : 'Enter the phone number you call with, then Save.',
          false,
        );
        return;
      }
      var val = normalizeDial(raw);
      if (!val) return;
      if (mode === 'browser_device') {
        // Device mode caller ID is always the personal line — already selected.
        setSoftphoneCallerIdMobileWrapVisible(false);
        if (spCallerIdMobile) spCallerIdMobile.value = val;
        updateSoftphoneOutboundMeta();
        return;
      }
      setSoftphoneCallerIdMobileWrapVisible(false);
      var agent = normalizeDial(spAgentPhoneCached || '');
      if (agent && val === agent) {
        softphoneSetStatus('Your personal cell rings first — it cannot be caller ID. Pick a workspace number.', true);
        renderSoftphoneCallerIdSelect(spAgentPhoneCached, spBankNumbers, spActiveFrom || spDefaultFrom);
        return;
      }
      if (spBankNumbers && spBankNumbers.indexOf(val) === -1) {
        softphoneSetStatus('Caller ID must be a workspace SignalWire number — not your personal cell.', true);
        renderSoftphoneCallerIdSelect(spAgentPhoneCached, spBankNumbers, spActiveFrom || spDefaultFrom);
        return;
      }
      saveSoftphoneLeadCallerId(val).catch(function (err) {
        softphoneSetStatus((err && err.message) || 'Could not save caller ID.', true);
      });
    });
  }

  function saveSoftphoneDeviceCallerId(raw) {
    var normalized = normalizeDial(raw);
    if (!normalized) {
      softphoneSetStatus('Enter a valid phone number (e.g. +15551234567).', true);
      if (spCallerIdMobileHint) spCallerIdMobileHint.textContent = 'Enter a valid E.164 number.';
      return Promise.reject(new Error('invalid phone'));
    }
    if (spCallerIdMobileHint) spCallerIdMobileHint.textContent = 'Saving…';
    return fetch('/workspace/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ agentPhone: normalized }),
    })
      .then(function (r) {
        return readJsonReply(r);
      })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.success) {
          throw new Error((res.j && res.j.error) || 'Could not save phone number.');
        }
        spAgentPhoneCached = normalized;
        if (spAgentPhone) spAgentPhone.value = normalized;
        if (spCallerIdMobile) spCallerIdMobile.value = normalized;
        setSoftphoneCallerIdMobileWrapVisible(false);
        renderSoftphoneCallerIdSelect(spAgentPhoneCached, spBankNumbers, spLeadCallerId);
        updateSoftphoneOutboundMeta();
        if (spCallerIdMobileHint) {
          spCallerIdMobileHint.textContent =
            'Leads see this number when you dial from your device. Use the cell/SIM on the phone you call with.';
        }
        softphoneSetStatus('Device caller ID saved: ' + formatCallerIdDisplay(normalized), false);
        if (typeof window.showAppToast === 'function') {
          window.showAppToast('Caller ID saved: ' + formatCallerIdDisplay(normalized), {
            variant: 'success',
          });
        }
      })
      .catch(function (err) {
        var msg = (err && err.message) || 'Could not save phone number.';
        if (spCallerIdMobileHint) spCallerIdMobileHint.textContent = msg;
        softphoneSetStatus(msg, true);
        throw err;
      });
  }

  if (spCallerIdMobileSave) {
    spCallerIdMobileSave.addEventListener('click', function () {
      saveSoftphoneDeviceCallerId(spCallerIdMobile ? spCallerIdMobile.value : '');
    });
  }
  if (spCallerIdMobile) {
    spCallerIdMobile.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveSoftphoneDeviceCallerId(spCallerIdMobile.value);
      }
    });
  }
  if (spCallerIdMobileWrap) {
    var modeNow = String(spWorkspaceCallMode || '').trim();
    if (modeNow !== 'browser_device') {
      spCallerIdMobileWrap.classList.add('hidden');
      spCallerIdMobileWrap.setAttribute('hidden', '');
      spCallerIdMobileWrap.setAttribute('aria-hidden', 'true');
    }
  }

  if (spAgentRingFixBtn) {
    spAgentRingFixBtn.addEventListener('click', function () {
      openSoftphoneSettingsTab();
      if (spAgentPhone) {
        try {
          spAgentPhone.focus();
        } catch (_) {}
      }
    });
  }

  var spModeSettingsLink = document.getElementById('softphoneModeSettingsLink');
  if (spModeSettingsLink) {
    spModeSettingsLink.addEventListener('click', openSoftphoneSettingsTab);
  }
  var spSettingsBtn = document.getElementById('softphoneSettingsBtn');
  if (spSettingsBtn) {
    spSettingsBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      openSoftphoneSettingsTab();
    });
  }

  if (spOpenAddLead) {
    spOpenAddLead.addEventListener('click', function () {
      var openBtn =
        document.getElementById('manualLeadOpen') ||
        document.getElementById('manualLeadOpenMobile') ||
        document.getElementById('manualLeadOpenSidebar');
      if (openBtn) openBtn.click();
    });
  }

  if (spBookmark) {
    syncSoftphoneBookmarkEnabled();
    spBookmark.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggleSoftphoneLeadBookmark();
    });
  }

  if (spDnc) {
    syncSoftphoneDncEnabled();
    spDnc.addEventListener('change', saveSoftphoneDnc);
    document.addEventListener('adhello-lead-dnc-changed', function (e) {
      var d = (e && e.detail) || {};
      if (d.source === 'softphone') return;
      var k = String(d.leadKey || '').trim().replace(/^lead:/i, '');
      if (k && k === softphoneLeadStorageKey()) spDnc.checked = !!d.doNotCall;
    });
  }

  if (spFollowupAt && typeof window.initGcalDatetimePicker === 'function') {
    try {
      softphoneFollowupPicker = window.initGcalDatetimePicker(spFollowupAt, {
        label: 'Follow-up date & time',
        triggerId: 'softphone-followup-at-trigger',
      });
    } catch (_) {
      softphoneFollowupPicker = null;
    }
  }
  if (spFollowupStrip) {
    spFollowupStrip.classList.remove('hidden');
    defaultSoftphoneFollowupDatetime();
  }

  if (spFollowupEnable && spFollowupWrap) {
    spFollowupEnable.addEventListener('change', function () {
      var on = !!spFollowupEnable.checked;
      spFollowupWrap.classList.toggle('hidden', !on);
      syncSoftphoneFollowupPresetsEnabled();
      if (on && spFollowupAt && !String(spFollowupAt.value || '').trim()) {
        defaultSoftphoneFollowupDatetime();
      }
    });
  }

  if (spFollowupPresets && spFollowupPresets.length) {
    syncSoftphoneFollowupPresetsEnabled();
    spFollowupPresets.forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (spFollowupEnable) spFollowupEnable.checked = true;
        if (spFollowupWrap) spFollowupWrap.classList.remove('hidden');
        syncSoftphoneFollowupPresetsEnabled();
        applySoftphoneFollowupPreset(btn.getAttribute('data-preset') || 'tomorrow');
      });
    });
  }

  if (spMinimize) {
    spMinimize.addEventListener('click', function (e) {
      e.stopPropagation();
      setSoftphoneCompact(true, { userExpanded: false });
    });
  }

  if (spCompactExpand) {
    spCompactExpand.addEventListener('click', function (e) {
      e.stopPropagation();
      setSoftphoneCompact(false, { userExpanded: true });
    });
  }

  if (spCompactHangup) {
    spCompactHangup.addEventListener('click', function (e) {
      e.stopPropagation();
      if (spHangup) spHangup.click();
    });
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      softphoneMarkDeviceHandoffHidden();
      return;
    }
    softphoneMaybeEndDeviceHandoffFromReturn();
  });
  window.addEventListener('pageshow', function () {
    softphoneMaybeEndDeviceHandoffFromReturn();
  });
  window.addEventListener('focus', function () {
    softphoneMaybeEndDeviceHandoffFromReturn();
  });

  try {
    var savedTab = localStorage.getItem(SOFTPHONE_TAB_KEY);
    if (savedTab) setSoftphoneTab(savedTab);
    else setSoftphoneTab('keypad');
  } catch (_) {
    setSoftphoneTab('keypad');
  }
  if (spDragHandle && spPanel) {
    spDragHandle.addEventListener('mousedown', function (e) {
      if (window.matchMedia('(max-width: 767px)').matches) return;
      if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea')) return;
      e.preventDefault();
      var br = spPanel.getBoundingClientRect();
      var ox = e.clientX - br.left;
      var oy = e.clientY - br.top;
      var pw = br.width;
      var ph = br.height;
      spPanel.style.setProperty('right', 'auto', 'important');
      function onMove(e2) {
        var nl = e2.clientX - ox;
        var nt = e2.clientY - oy;
        var maxL = window.innerWidth - pw - 8;
        var maxT = window.innerHeight - ph - 8;
        nl = Math.max(8, Math.min(nl, maxL));
        nt = Math.max(8, Math.min(nt, maxT));
        spPanel.style.setProperty('left', nl + 'px', 'important');
        spPanel.style.setProperty('top', nt + 'px', 'important');
        spPanel.style.setProperty('bottom', 'auto', 'important');
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        try {
          var b = spPanel.getBoundingClientRect();
          localStorage.setItem(
            SOFTPHONE_POS_KEY,
            JSON.stringify({ dock: 'float', left: Math.round(b.left), top: Math.round(b.top) })
          );
        } catch (e2) {}
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  var spCompactBarEl = document.getElementById('softphoneCompactBar');
  if (spCompactBarEl && spPanel) {
    spCompactBarEl.addEventListener('mousedown', function (e) {
      if (!softphoneSession.compact) return;
      if (window.matchMedia('(max-width: 767px)').matches) return;
      if (e.target && e.target.closest && e.target.closest('button, a, input, select, textarea')) return;
      e.preventDefault();
      var br = spPanel.getBoundingClientRect();
      var ox = e.clientX - br.left;
      var oy = e.clientY - br.top;
      var pw = br.width;
      var ph = br.height;
      spPanel.classList.add('softphone-panel--compact-dragging');
      function onMove(e2) {
        var nl = e2.clientX - ox;
        var nt = e2.clientY - oy;
        var maxL = window.innerWidth - pw - 8;
        var maxT = window.innerHeight - ph - 8;
        nl = Math.max(8, Math.min(nl, maxL));
        nt = Math.max(8, Math.min(nt, maxT));
        spPanel.style.setProperty('left', nl + 'px', 'important');
        spPanel.style.setProperty('top', nt + 'px', 'important');
        spPanel.style.setProperty('right', 'auto', 'important');
        spPanel.style.setProperty('bottom', 'auto', 'important');
      }
      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        spPanel.classList.remove('softphone-panel--compact-dragging');
        try {
          var b = spPanel.getBoundingClientRect();
          localStorage.setItem(
            SOFTPHONE_COMPACT_POS_KEY,
            JSON.stringify({ left: Math.round(b.left), top: Math.round(b.top) })
          );
        } catch (_) {}
      }
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }
  if (spCall) spCall.addEventListener('click', function () { runSoftphoneAction('call'); });
  if (spVm) spVm.addEventListener('click', function () { runSoftphoneAction('voicemail_drop'); });
  if (spTo) {
    spTo.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        runSoftphoneAction('call');
      }
    });
  }
  if (spFrom) {
    spFrom.addEventListener('change', function () {
      updateSoftphoneOutboundMeta();
      refreshSoftphoneWebrtcDiagnostics();
    });
  }
  if (spCallModeSelect) {
    spCallModeSelect.addEventListener('change', function () {
      var nextMode = String(spCallModeSelect.value || '').trim() || 'cloud_dial';
      var prevMode = spWorkspaceCallMode;
      spWorkspaceCallMode = nextMode;
      updateSoftphoneCallModeUi();
      if (spCallModeSaveHint) spCallModeSaveHint.textContent = 'Saving…';
      spCallModeSelect.disabled = true;
      fetch('/workspace/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ callMode: nextMode }),
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (res) {
          if (!res.ok || !res.j || !res.j.success) {
            throw new Error((res.j && res.j.error) || 'Could not save call routing mode.');
          }
          if (spCallModeSaveHint) spCallModeSaveHint.textContent = 'Saved';
          if (nextMode === 'agent_first' && !normalizeDial(spAgentPhoneCached || '')) {
            if (spCallModeSaveHint) {
              spCallModeSaveHint.textContent = 'Saved — set Your mobile below so we can ring your cell first.';
            }
            if (spAgentPhone) {
              try {
                spAgentPhone.focus();
              } catch (_) {}
            }
          }
          if (nextMode === 'browser_device' && !normalizeDial(spAgentPhoneCached || '')) {
            if (spCallModeSaveHint) {
              spCallModeSaveHint.textContent =
                'Saved — set the phone number you call with (caller ID leads will see).';
            }
            if (spCallerIdMobile) {
              try {
                spCallerIdMobile.focus();
              } catch (_) {}
            } else if (spAgentPhone) {
              try {
                spAgentPhone.focus();
              } catch (_) {}
            }
          }
          updateSoftphoneAgentRingLine();
          refreshSoftphoneCallOptions().then(function () {
            refreshSoftphoneWebrtcDiagnostics();
          }).catch(function () {
            refreshSoftphoneWebrtcDiagnostics();
          });
        })
        .catch(function (err) {
          spWorkspaceCallMode = prevMode || 'cloud_dial';
          updateSoftphoneCallModeUi();
          if (spCallModeSaveHint) {
            spCallModeSaveHint.textContent = (err && err.message) || 'Could not save';
          }
        })
        .finally(function () {
          spCallModeSelect.disabled = spCallModeLocked;
          updateSoftphoneSettingsPanels();
        });
    });
  }
  var spAgentPhoneSaveTimer = null;
  function saveSoftphoneAgentPhone() {
    if (!spAgentPhone || spCallModeLocked) return;
    clearTimeout(spAgentPhoneSaveTimer);
    spAgentPhoneSaveTimer = setTimeout(function () {
      var hint = document.getElementById('softphoneAgentPhoneHint');
      if (hint) hint.textContent = 'Saving…';
      fetch('/workspace/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ agentPhone: spAgentPhone.value || '' }),
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (res) {
          if (!res.ok || !res.j || !res.j.success) {
            throw new Error((res.j && res.j.error) || 'Could not save agent phone.');
          }
          spAgentPhoneCached = normalizeDial(spAgentPhone.value || '');
          renderSoftphoneCallerIdSelect(spAgentPhoneCached, spBankNumbers, spLeadCallerId);
          updateSoftphoneAgentRingLine();
          updateSoftphoneOutboundMeta();
          if (hint) {
            hint.textContent =
              String(spWorkspaceCallMode || '').trim() === 'browser_device'
                ? 'Saved. Leads see this number when you dial from your device.'
                : 'Saved. SignalWire rings this personal cell first; workspace numbers are caller ID only.';
          }
        })
        .catch(function (err) {
          if (hint) hint.textContent = (err && err.message) || 'Could not save agent phone.';
        });
    }, 450);
  }
  if (spAgentPhone) {
    spAgentPhone.addEventListener('change', saveSoftphoneAgentPhone);
    spAgentPhone.addEventListener('blur', saveSoftphoneAgentPhone);
  }
  var spAgentTestRingBtn = document.getElementById('softphoneAgentTestRingBtn');
  var spAgentTestSmsBtn = document.getElementById('softphoneAgentTestSmsBtn');
  var spAgentTestRingMsg = document.getElementById('softphoneAgentTestRingMsg');
  function softphoneAgentPhoneBody() {
    return {
      agentPhone: (spAgentPhone && spAgentPhone.value) || spAgentPhoneCached || '',
    };
  }
  if (spAgentTestRingBtn) {
    spAgentTestRingBtn.addEventListener('click', function () {
      if (spAgentTestRingMsg) spAgentTestRingMsg.textContent = 'Preparing dial-in test…';
      spAgentTestRingBtn.disabled = true;
      if (spAgentTestSmsBtn) spAgentTestSmsBtn.disabled = true;
      fetch('/leads/telephony/test-agent-ring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(softphoneAgentPhoneBody()),
      })
        .then(function (r) {
          return readJsonReply(r);
        })
        .then(function (res) {
          var text =
            (res.j && (res.j.message || res.j.error)) ||
            (res.ok ? 'Call placed.' : 'Test ring failed.');
          if (res.j && res.j.dialMode === 'agent_dial_in' && res.j.dialInNumber) {
            text =
              (res.j.message || text) +
              ' Dial ' +
              formatCallerIdDisplay(res.j.dialInNumber) +
              ' from your cell now.';
            try {
              window.open('tel:' + String(res.j.dialInNumber).replace(/[^\d+]/g, ''), '_self');
            } catch (_) {}
          } else {
            if (res.j && res.j.from && res.j.to) {
              text +=
                ' From ' +
                formatCallerIdDisplay(res.j.from) +
                ' → ' +
                formatCallerIdDisplay(res.j.to) +
                '.';
            }
            if (res.j && res.j.status) text += ' Status: ' + String(res.j.status) + '.';
            if (res.j && res.j.answeredBy) text += ' Answered by: ' + String(res.j.answeredBy) + '.';
          }
          if (spAgentTestRingMsg) spAgentTestRingMsg.textContent = text;
          softphoneSetStatus(text, !res.ok);
        })
        .catch(function (err) {
          var msg = (err && err.message) || 'Test ring failed.';
          if (spAgentTestRingMsg) spAgentTestRingMsg.textContent = msg;
          softphoneSetStatus(msg, true);
        })
        .finally(function () {
          spAgentTestRingBtn.disabled = false;
          if (spAgentTestSmsBtn) spAgentTestSmsBtn.disabled = false;
        });
    });
  }
  if (spAgentTestSmsBtn) {
    spAgentTestSmsBtn.addEventListener('click', function () {
      if (spAgentTestRingMsg) spAgentTestRingMsg.textContent = 'Sending test SMS…';
      spAgentTestSmsBtn.disabled = true;
      if (spAgentTestRingBtn) spAgentTestRingBtn.disabled = true;
      fetch('/leads/telephony/test-agent-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(softphoneAgentPhoneBody()),
      })
        .then(function (r) {
          return readJsonReply(r);
        })
        .then(function (res) {
          var text =
            (res.j && (res.j.message || res.j.error)) ||
            (res.ok ? 'SMS sent.' : 'Test SMS failed.');
          if (spAgentTestRingMsg) spAgentTestRingMsg.textContent = text;
          softphoneSetStatus(text, !res.ok);
        })
        .catch(function (err) {
          var msg = (err && err.message) || 'Test SMS failed.';
          if (spAgentTestRingMsg) spAgentTestRingMsg.textContent = msg;
          softphoneSetStatus(msg, true);
        })
        .finally(function () {
          spAgentTestSmsBtn.disabled = false;
          if (spAgentTestRingBtn) spAgentTestRingBtn.disabled = false;
        });
    });
  }
  function softphoneFocusDialInput() {
    if (!spTo || spTo.hasAttribute('readonly')) return;
    try {
      spTo.focus();
    } catch (_) {}
  }
  function softphoneIsVisible() {
    return !!(spModal && !spModal.classList.contains('hidden'));
  }
  document.addEventListener('keydown', function (e) {
    if (!softphoneIsVisible()) return;
    var target = e.target;
    var inEditable = target && (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable
    );
    if (e.key === 'Escape') {
      e.preventDefault();
      if (spHangup) spHangup.click();
      return;
    }
    if (e.key === 'm' || e.key === 'M') {
      if (!inEditable && spMute) { e.preventDefault(); spMute.click(); }
      return;
    }
    if (e.key === 'h' || e.key === 'H') {
      if (!inEditable && spHold) { e.preventDefault(); spHold.click(); }
      return;
    }
    if (inEditable) return;
    if (/^[0-9*#]$/.test(e.key) && spTo) {
      e.preventDefault();
      spTo.value = String(spTo.value || '') + e.key;
      try { spTo.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
      if (!spTo.hasAttribute('readonly')) spTo.focus();
    }
  });
  if (spKeys && spKeys.length && spTo) {
    spKeys.forEach(function (k) {
      k.addEventListener('click', function () {
        var key = String(k.getAttribute('data-key') || '');
        spTo.value = String(spTo.value || '') + key;
        try { spTo.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
        if (!spTo.hasAttribute('readonly')) spTo.focus();
      });
    });
  }
  if (spRecentList && spTo) {
    spRecentList.addEventListener('click', function (e) {
      var fill = e.target.closest('.softphone-recent-fill');
      if (fill) {
        applySoftphoneListSelection(fill);
        setSoftphoneTab('keypad');
        softphoneFocusDialInput();
        return;
      }
      var callBtn = e.target.closest('.softphone-recent-call');
      if (callBtn) {
        applySoftphoneListSelection(callBtn);
        runSoftphoneAction('call');
      }
    });
  }
  function bindSoftphoneContactListClicks(host) {
    if (!host || !spTo || host.dataset.softphoneListBound === '1') return;
    host.dataset.softphoneListBound = '1';
    host.addEventListener('click', function (e) {
      var fill = e.target.closest('.softphone-queue-fill');
      if (fill) {
        openSoftphoneContactOnKeypad(fill);
        return;
      }
      var callBtn = e.target.closest('.softphone-queue-call');
      if (callBtn) {
        openSoftphoneContactOnKeypad(callBtn);
      }
    });
  }
  bindSoftphoneContactListClicks(spQueueList);
  bindSoftphoneContactListClicks(spContactsList);
  if (spPrevLeadBtn) {
    spPrevLeadBtn.addEventListener('click', function () {
      stepSoftphoneFocusLead(-1);
    });
  }
  if (spNextLeadBtn) {
    spNextLeadBtn.addEventListener('click', function () {
      stepSoftphoneFocusLead(1, { autoCall: true });
    });
  }
  if (spMute) {
    spMute.addEventListener('click', function () {
      if (softphoneSession.webrtc && softphoneSession.relayCall) {
        try { softphoneSession.relayCall.toggleAudioMute(); } catch (e) {}
        softphoneSession.muted = !softphoneSession.muted;
        spMute.textContent = softphoneSession.muted ? 'Unmute' : 'Mute';
        updateControlToggles();
        softphoneSetStatus(softphoneSession.muted ? 'Mic muted (WebRTC).' : 'Mic unmuted.');
        return;
      }
      softphoneSession.muted = !softphoneSession.muted;
      spMute.textContent = softphoneSession.muted ? 'Unmute' : 'Mute';
      updateControlToggles();
      softphoneSetStatus(softphoneSession.muted ? 'Mic muted (UI state).' : 'Mic unmuted.');
    });
  }
  if (spHold) {
    spHold.addEventListener('click', function () {
      if (softphoneSession.webrtc && softphoneSession.relayCall) {
        try { softphoneSession.relayCall.toggleHold(); } catch (e) {}
        softphoneSession.hold = !softphoneSession.hold;
        spHold.textContent = softphoneSession.hold ? 'Resume' : 'Hold';
        updateControlToggles();
        softphoneSetStatus(softphoneSession.hold ? 'On hold (WebRTC).' : 'Resumed.');
        return;
      }
      softphoneSession.hold = !softphoneSession.hold;
      spHold.textContent = softphoneSession.hold ? 'Resume' : 'Hold';
      updateControlToggles();
      softphoneSetStatus(softphoneSession.hold ? 'Call on hold (UI state).' : 'Call resumed.');
    });
  }
  if (spSpeaker) {
    spSpeaker.addEventListener('click', function () {
      if (!spSpeakerSelect || !spSpeakerSelect.options || spSpeakerSelect.options.length <= 1) {
        openSoftphoneSettingsTab();
        runSoftphoneMicSpeakerTest();
        return;
      }
      var opts = [];
      for (var i = 0; i < spSpeakerSelect.options.length; i++) {
        var o = spSpeakerSelect.options[i];
        if (o && o.value) opts.push(o);
      }
      if (!opts.length) {
        openSoftphoneSettingsTab();
        runSoftphoneMicSpeakerTest();
        return;
      }
      var idx = 0;
      for (var j = 0; j < opts.length; j++) {
        if (opts[j].value === spPreferredSpeakerId) {
          idx = j;
          break;
        }
      }
      var next = opts[(idx + 1) % opts.length];
      spPreferredSpeakerId = String(next.value || '').trim();
      spSpeakerSelect.value = spPreferredSpeakerId;
      saveSoftphoneAudioPrefs();
      softphoneSession.speaker = true;
      updateControlToggles();
      applySoftphoneAudioOutput(true)
        .then(function () { return playSoftphoneRemoteAudio(); })
        .then(function () {
          softphoneSetStatus('Hear call on: ' + String(next.textContent || 'selected output'));
        });
    });
  }
  if (spMicSelect) {
    spMicSelect.addEventListener('change', function () {
      spPreferredMicId = String(spMicSelect.value || '').trim();
      saveSoftphoneAudioPrefs();
      applySoftphoneMicToActiveCall();
      var label =
        spMicSelect.options && spMicSelect.selectedIndex >= 0
          ? spMicSelect.options[spMicSelect.selectedIndex].text
          : 'Default microphone';
      setSoftphoneMicStatus('Microphone: ' + label, false);
    });
  }
  if (spSpeakerSelect) {
    spSpeakerSelect.addEventListener('change', function () {
      spPreferredSpeakerId = String(spSpeakerSelect.value || '').trim();
      saveSoftphoneAudioPrefs();
      softphoneSession.speaker = !!spPreferredSpeakerId;
      updateControlToggles();
      var label =
        spSpeakerSelect.options && spSpeakerSelect.selectedIndex >= 0
          ? spSpeakerSelect.options[spSpeakerSelect.selectedIndex].text
          : 'Default speakers';
      applySoftphoneAudioOutput(true)
        .then(function () { return playSoftphoneRemoteAudio(); })
        .then(function () {
          setSoftphoneMicStatus('Output: ' + label, false);
        });
    });
  }
  if (spTestMicBtn) {
    spTestMicBtn.addEventListener('click', function () {
      runSoftphoneMicSpeakerTest();
    });
  }
  if (spSoundcheckBtn) {
    spSoundcheckBtn.addEventListener('click', function () {
      runSoftphoneSoundcheck();
    });
  }
  if (spEnableAudioBtn) {
    spEnableAudioBtn.addEventListener('click', function () {
      applySoftphoneAudioToActiveCall().then(function (playing) {
        if (playing) {
          softphoneSetStatus('Call audio enabled on your selected output.');
          startSoftphoneRemoteAudioWatchdog();
        }
      });
    });
  }
  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', function () {
      refreshSoftphoneAudioDevices({ requestPermission: false })
        .then(function (result) {
          var summary = softphoneAudioDeviceSummary(result.mics, result.speakers);
          setSoftphoneMicStatus('Devices updated — ' + summary.micLabel + ' · ' + summary.spkLabel, false);
        })
        .catch(function () {});
    });
  }
  (function initSoftphoneAudioPrefs() {
    var prefs = loadSoftphoneAudioPrefs();
    spPreferredMicId = prefs.micId;
    spPreferredSpeakerId = prefs.speakerId;
    syncSoftphoneAudioSelectValues();
    refreshSoftphoneAudioDevices({ requestPermission: false }).catch(function () {});
  })();
  if (spKeypad) {
    spKeypad.addEventListener('click', function () {
      setSoftphoneTab('keypad');
      softphoneFocusDialInput();
      softphoneSetStatus('Keypad ready. Use on-screen keys or keyboard digits.');
    });
  }
  if (spTransfer) {
    spTransfer.addEventListener('click', function () {
      softphoneSetStatus('Transfer workflow is coming soon.');
    });
  }
  if (spRecord) {
    spRecord.addEventListener('click', function () {
      performCloudRecordingToggle();
    });
  }
  if (spHangup) {
    spHangup.addEventListener('click', function () {
      // Stuck "DIALING" must always be cancelable without forcing wrap-up (which locks Call).
      if (softphoneSession.state === 'dialing') {
        softphoneForceAbortDial('Dial canceled. You can call again.');
        return;
      }
      if (softphoneSession.state !== 'in_call') {
        if (softphoneSession.state === 'ended' || softphoneSession.wrapRequired) {
          softphoneSetWrapRequired(false);
          softphoneSetCallState('ready');
          softphoneSetStatus('Ready. Tap Call or Redial.', false);
          updateSoftphoneHangupButtonLabel();
          return;
        }
        softphoneSetStatus('No active call to hang up.', true);
        return;
      }
      // My device dialer: browser never learns native hang-up — user confirms done.
      if (softphoneIsDeviceHandoffActive() || softphoneSession.deviceHandoffPending) {
        softphoneCompleteDeviceHandoff(
          'Call marked done. Quick log is optional below — or dial the next lead.',
        );
        return;
      }
      if (softphoneSession.webrtc && softphoneSession.relayCall) {
        spHangup.disabled = true;
        try { softphoneSession.relayCall.hangup({ cause: 'NORMAL_CLEARING' }, true); } catch (e) {}
        softphoneClearWebrtcSession();
        softphoneSession.callSid = '';
        softphoneStopPolling();
        softphoneResetRecordingState();
        softphoneSetWrapRequired(false);
        softphoneSetCallState('ready');
        softphoneSetStatus('Call ended. Quick log is optional below — or dial again.');
        spHangup.disabled = false;
        updateSoftphoneHangupButtonLabel();
        return;
      }
      if (!softphoneSession.callSid) {
        softphoneForceAbortDial('Call ended. You can call again.');
        updateSoftphoneHangupButtonLabel();
        return;
      }
      spHangup.disabled = true;
      requestSoftphoneCloudHangup(softphoneSession.callSid)
        .then(function () {
          softphoneResetRecordingState();
          softphoneSetWrapRequired(false);
          softphoneSetCallState('ready');
          softphoneSetStatus('Call ended. Quick log is optional below — or dial again.');
        })
        .catch(function (err) {
          softphoneSetStatus((err && err.message) || 'Hangup failed.', true);
        })
        .finally(function () {
          spHangup.disabled = false;
          updateSoftphoneHangupButtonLabel();
        });
    });
  }
  if (spRedial) {
    spRedial.addEventListener('click', function () {
      softphoneRedialSameNumber();
    });
  }
  if (spVmNow) {
    spVmNow.addEventListener('click', function () {
      var to = normalizeDial(softphoneSession.activeNumber || (spTo ? spTo.value : ''));
      if (!to) {
        softphoneSetStatus('Set a dial number first before Drop VM + Next.', true);
        return;
      }
      spVmNow.disabled = true;
      var beginVm = function () {
        softphoneSetStatus('Starting automated voicemail drop to this number...');
        return startCloudSoftphoneDial(to, 'voicemail_drop', { forceCloudVoicemail: true });
      };
      var hangupCurrent = Promise.resolve();
      if (softphoneSession.webrtc && softphoneSession.relayCall) {
        try { softphoneSession.relayCall.hangup({ cause: 'NORMAL_CLEARING' }, true); } catch (e) {}
        softphoneClearWebrtcSession();
      } else if (softphoneSession.callSid && softphoneSession.state !== 'ended') {
        hangupCurrent = requestSoftphoneCloudHangup(softphoneSession.callSid).catch(function () {
          return { alreadyCompleted: true };
        });
      }
      hangupCurrent
        .then(beginVm)
        .catch(function (err) {
          softphoneSetStatus((err && err.message) || 'Voicemail drop failed.', true);
        })
        .finally(function () {
          spVmNow.disabled = false;
        });
    });
  }
  function completeWrap() {
    var selection = readSoftphoneQuickLogSelection();
    var disp = selection
      ? (selection.disposition || selection.value || selection.label)
      : (spDisposition ? String(spDisposition.value || '').trim() : '');
    var notes = spNotes ? String(spNotes.value || '').trim() : '';
    if (!disp) {
      softphoneSetStatus('Select a quick log to complete wrap-up.', true);
      setSoftphoneWrapFeedback('Pick a quick log first.', true);
      return;
    }
    var key = softphoneLeadStorageKey();
    if (key && spSyncGhlOnDone && spSyncGhlOnDone.checked) {
      pushSoftphoneLeadToGhl();
      return;
    }
    var finalize = function () {
      if (spNextStep) {
        spNextStep.textContent = softphoneWrapNextStepHint(
          selection ? selection.label || softphoneOutcomeLabel(selection.disposition || disp) : softphoneOutcomeLabel(disp),
        );
        spNextStep.classList.remove('hidden');
      }
      softphoneUnlockAfterWrap();
      softphoneSetStatus('Wrap-up completed. Ready for next dial.');
      if (typeof window.dispatchEvent === 'function') {
        window.dispatchEvent(
          new CustomEvent('adhello-softphone-wrap-complete', {
            detail: {
              leadKey: key,
              disposition: disp,
              notes: notes,
              number: String(softphoneSession.activeNumber || (spTo ? spTo.value : '')),
            },
          })
        );
      }
    };
    if (key) {
      if (spCompleteWrap) spCompleteWrap.disabled = true;
      saveSoftphoneWrapContext()
        .then(finalize)
        .catch(function (err) {
          var msg = (err && err.message) || 'Wrap-up save failed.';
          softphoneSetStatus(msg, true);
          setSoftphoneWrapFeedback(msg, true);
        })
        .finally(function () {
          if (spCompleteWrap) spCompleteWrap.disabled = false;
        });
      return;
    }
    finalize();
  }
  if (spQuickLogRow) {
    spQuickLogRow.addEventListener('click', function (e) {
      var btn = e.target.closest('.softphone-quick-log');
      if (!btn) return;
      softphoneQuickSetOutcome(softphoneBtnSelectionValue(btn));
    });
  }
  if (spPushGhl) spPushGhl.addEventListener('click', function () { pushSoftphoneLeadToGhl(); });
  if (spCompleteWrap) spCompleteWrap.addEventListener('click', completeWrap);
  if (spSyncGhlOnDone) {
    try {
      var savedSyncPref = localStorage.getItem(SOFTPHONE_SYNC_GHL_ON_DONE_KEY);
      if (savedSyncPref === '0') spSyncGhlOnDone.checked = false;
    } catch (_) {}
    syncSoftphoneDoneLabel();
    spSyncGhlOnDone.addEventListener('change', function () {
      try {
        localStorage.setItem(SOFTPHONE_SYNC_GHL_ON_DONE_KEY, spSyncGhlOnDone.checked ? '1' : '0');
      } catch (_) {}
      syncSoftphoneDoneLabel();
    });
  }
  if (spSkipWrap) spSkipWrap.addEventListener('click', softphoneSkipWrap);
  if (spAiSummary) {
    spAiSummary.addEventListener('click', function () {
      var selection = readSoftphoneQuickLogSelection();
      var disp = selection
        ? (selection.disposition || selection.value || selection.label)
        : (spDisposition ? String(spDisposition.value || '').trim() : '');
      var notes = spNotes ? String(spNotes.value || '').trim() : '';
      if (!disp) {
        softphoneSetStatus('Pick a quick log first.', true);
        setSoftphoneWrapFeedback('Pick a quick log first.', true);
        return;
      }
      var original = spAiSummary.textContent;
      spAiSummary.disabled = true;
      spAiSummary.textContent = 'Generating…';
      fetch('/leads/telephony/ai-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          disposition: disp,
          notes: notes,
          number: softphoneSession.activeNumber || (spTo ? spTo.value : ''),
        }),
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (res) {
          if (!res.ok || !res.j || !res.j.success) throw new Error((res.j && res.j.error) || 'AI summary failed.');
          if (spNotes && res.j.summary) spNotes.value = res.j.summary;
          if (spNextStep) spNextStep.textContent = (res.j.nextStep || '') + (res.j.followupSms ? ' Suggested SMS: ' + res.j.followupSms : '');
          softphoneSetStatus('AI summary generated.');
        })
        .catch(function (err) {
          softphoneSetStatus((err && err.message) || 'AI summary failed.', true);
        })
        .finally(function () {
          spAiSummary.disabled = false;
          spAiSummary.textContent = original;
        });
    });
  }

  function setSidebarNewOpen(wrap, open) {
    var toggle = wrap.querySelector('[data-sidebar-new-toggle]');
    var menu = wrap.querySelector('.sidebar-new-menu');
    if (!toggle || !menu) return;
    menu.hidden = !open;
    wrap.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  document.addEventListener('click', function (e) {
    var toggle = e.target.closest('[data-sidebar-new-toggle]');
    document.querySelectorAll('[data-sidebar-new]').forEach(function (wrap) {
      if (toggle && wrap.contains(toggle)) setSidebarNewOpen(wrap, !wrap.classList.contains('is-open'));
      else setSidebarNewOpen(wrap, false);
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('[data-sidebar-new].is-open').forEach(function (wrap) { setSidebarNewOpen(wrap, false); });
  });

  var mlModal = document.getElementById('manualLeadModal');
  var mlOpen = document.getElementById('manualLeadOpen');
  var mlOpenM = document.getElementById('manualLeadOpenMobile');
  var mlOpenSidebar = document.getElementById('manualLeadOpenSidebar');
  var mlClose = document.getElementById('manualLeadClose');
  var mlCancel = document.getElementById('manualLeadCancel');
  var mlBackdrop = document.getElementById('manualLeadBackdrop');
  var mlForm = document.getElementById('manualLeadForm');
  var mlErr = document.getElementById('manualLeadError');
  var mlPushWrap = document.getElementById('manualLeadPushWrap');
  var mlPushList = document.getElementById('manualLeadPushList');
  var mlPushEmpty = document.getElementById('manualLeadPushEmpty');
  var mlPushLoading = document.getElementById('manualLeadPushLoading');
  var mlPushDenied = document.getElementById('manualLeadPushDenied');
  var mlPushPackages = [];
  var mlPushTeammates = [];
  var mlSubmitBtn = document.getElementById('manualLeadSubmit');

  function selectedManualPushPackageIds() {
    var ids = [];
    if (!mlPushList) return ids;
    mlPushList.querySelectorAll('input[name="pushPackageIds"]:checked').forEach(function (cb) {
      var id = String(cb.value || '').trim();
      if (id) ids.push(id);
    });
    return ids;
  }

  function selectedManualPushMemberIds() {
    var ids = [];
    if (!mlPushList) return ids;
    mlPushList.querySelectorAll('input[name="pushMemberIds"]:checked').forEach(function (cb) {
      var id = String(cb.value || '').trim();
      if (id) ids.push(id);
    });
    return ids;
  }

  function selectedManualPushCount() {
    return selectedManualPushPackageIds().length + selectedManualPushMemberIds().length;
  }

  function syncManualLeadSubmitLabel() {
    if (!mlSubmitBtn || mlSubmitBtn.disabled) return;
    var n = selectedManualPushCount();
    mlSubmitBtn.textContent = n ? ('Save & send to ' + n + ' teammate' + (n === 1 ? '' : 's')) : 'Save to pipeline';
  }

  function resetManualLeadPushUi() {
    if (mlPushList) {
      mlPushList.querySelectorAll('input[type="checkbox"]').forEach(function (cb) { cb.checked = false; });
    }
    syncManualLeadSubmitLabel();
  }

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  }

  function renderManualLeadPushTargets(packages, teammates) {
    mlPushPackages = Array.isArray(packages) ? packages : [];
    mlPushTeammates = Array.isArray(teammates) ? teammates : [];
    if (!mlPushWrap) return;
    mlPushWrap.setAttribute('data-manual-push-loaded', '1');
    if (mlPushLoading) mlPushLoading.classList.add('hidden');
    if (mlPushDenied) mlPushDenied.classList.add('hidden');
    if (!mlPushList) return;
    if (!mlPushPackages.length && !mlPushTeammates.length) {
      mlPushList.innerHTML = '';
      mlPushList.classList.add('hidden');
      if (mlPushEmpty) mlPushEmpty.classList.remove('hidden');
      syncManualLeadSubmitLabel();
      return;
    }
    if (mlPushEmpty) mlPushEmpty.classList.add('hidden');
    var html = '';
    if (mlPushTeammates.length) {
      html += '<p class="sm:col-span-2 text-[10px] font-black uppercase tracking-widest text-brand-muted">Workspace team (free referral)</p>';
      html += mlPushTeammates.map(function (tm) {
        var id = String(tm.id || '');
        var name = String(tm.name || tm.email || 'Teammate');
        var role = tm.role ? ' · ' + String(tm.role).toUpperCase() : '';
        var email = tm.email ? ' · ' + String(tm.email) : '';
        return '<label class="inline-flex items-start gap-2 rounded-xl border border-brand-border/60 dark:border-white/10 bg-white dark:bg-slate-900/60 px-3 py-2.5 text-sm font-semibold text-brand-dark dark:text-white cursor-pointer">'
          + '<input type="checkbox" name="pushMemberIds" value="' + escapeHtml(id) + '" class="mt-0.5 accent-brand-yellow" />'
          + '<span>' + escapeHtml(name) + '<span class="text-brand-muted">' + escapeHtml(role + email) + '</span></span>'
          + '</label>';
      }).join('');
    }
    if (mlPushPackages.length) {
      html += '<p class="sm:col-span-2 text-[10px] font-black uppercase tracking-widest text-brand-muted mt-1">Appointment packages</p>';
      html += mlPushPackages.map(function (pkg) {
        var id = String(pkg.id || '');
        var name = String(pkg.businessName || 'Contractor');
        var trade = pkg.trade ? ' · ' + String(pkg.trade) : '';
        return '<label class="inline-flex items-start gap-2 rounded-xl border border-brand-border/60 dark:border-white/10 bg-white dark:bg-slate-900/60 px-3 py-2.5 text-sm font-semibold text-brand-dark dark:text-white cursor-pointer">'
          + '<input type="checkbox" name="pushPackageIds" value="' + escapeHtml(id) + '" class="mt-0.5 accent-brand-yellow" />'
          + '<span>' + escapeHtml(name) + '<span class="text-brand-muted">' + escapeHtml(trade) + '</span></span>'
          + '</label>';
      }).join('');
    }
    mlPushList.innerHTML = html;
    mlPushList.classList.remove('hidden');
    mlPushList.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
      cb.addEventListener('change', syncManualLeadSubmitLabel);
    });
    syncManualLeadSubmitLabel();
  }

  function showManualLeadPushDenied() {
    if (mlPushLoading) mlPushLoading.classList.add('hidden');
    if (mlPushList) { mlPushList.innerHTML = ''; mlPushList.classList.add('hidden'); }
    if (mlPushEmpty) mlPushEmpty.classList.add('hidden');
    if (mlPushDenied) mlPushDenied.classList.remove('hidden');
    if (mlPushWrap) mlPushWrap.setAttribute('data-manual-push-loaded', '1');
  }

  function loadManualLeadPushTargets() {
    if (!mlPushWrap) return;
    if (mlPushWrap.getAttribute('data-manual-push-loaded') === '1') return;
    if (mlPushLoading) mlPushLoading.classList.remove('hidden');
    if (mlPushDenied) mlPushDenied.classList.add('hidden');
    if (mlPushEmpty) mlPushEmpty.classList.add('hidden');
    fetch('/appointments/appointment-packages/push-targets', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (r) { return readJsonReply(r); })
      .then(function (_ref) {
        var ok = _ref.ok;
        var data = _ref.j;
        if (!ok || !data || !data.success) {
          showManualLeadPushDenied();
          return;
        }
        renderManualLeadPushTargets(data.packages || [], data.teammates || []);
      })
      .catch(function () {
        showManualLeadPushDenied();
      });
  }

  function openManualLead() {
    if (!mlModal) return;
    mlModal.classList.remove('hidden');
    mlModal.classList.add('flex');
    mlModal.setAttribute('aria-hidden', 'false');
    if (mlErr) { mlErr.classList.add('hidden'); mlErr.textContent = ''; }
    var mobileMenu = document.getElementById('mobileMenu');
    if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
      mobileMenu.classList.add('hidden', 'opacity-0', 'pointer-events-none');
    }
    loadManualLeadPushTargets();
    var t = document.getElementById('manualTitle');
    if (t) setTimeout(function () { t.focus(); }, 100);
  }
  function closeManualLead() {
    if (!mlModal) return;
    mlModal.classList.add('hidden');
    mlModal.classList.remove('flex');
    mlModal.setAttribute('aria-hidden', 'true');
    if (mlForm) mlForm.reset();
    resetManualLeadPushUi();
    if (mlFileInput) { mlFileInput.value = ''; mlFileInput.disabled = false; if (mlFileName) { mlFileName.textContent = ''; mlFileName.classList.add('hidden'); } }
    if (mlUploadSubmit) { mlUploadSubmit.disabled = true; mlUploadSubmit.textContent = 'Upload & import'; }
    var mlUploadIcon = document.getElementById('manualLeadUploadIcon');
    var mlUploadSpinner = document.getElementById('manualLeadUploadSpinner');
    var mlUploadLoadingLabel = document.getElementById('manualLeadUploadLoadingLabel');
    var mlUploadIdleCopy = document.getElementById('manualLeadUploadIdleCopy');
    var mlUploadChooseLabel = document.getElementById('manualLeadUploadChooseLabel');
    if (mlUploadIcon) mlUploadIcon.classList.remove('hidden');
    if (mlUploadSpinner) mlUploadSpinner.classList.add('hidden');
    if (mlUploadLoadingLabel) mlUploadLoadingLabel.classList.add('hidden');
    if (mlUploadIdleCopy) mlUploadIdleCopy.classList.remove('hidden');
    if (mlUploadChooseLabel) mlUploadChooseLabel.classList.remove('hidden');
    switchManualLeadTab('single');
  }
  if (mlOpen) mlOpen.addEventListener('click', openManualLead);
  if (mlOpenM) mlOpenM.addEventListener('click', openManualLead);
  if (mlOpenSidebar) mlOpenSidebar.addEventListener('click', openManualLead);
  if (mlClose) mlClose.addEventListener('click', closeManualLead);
  if (mlCancel) mlCancel.addEventListener('click', closeManualLead);
  if (mlBackdrop) mlBackdrop.addEventListener('click', closeManualLead);
  if (mlForm) {
    mlForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (mlErr) { mlErr.classList.add('hidden'); mlErr.textContent = ''; }
      var fd = new FormData(mlForm);
      var title = (fd.get('title') || '').toString().trim();
      if (!title) return;
      var websiteRaw = (fd.get('website') || '').toString().trim();
      if (websiteRaw && !/^https?:\/\//i.test(websiteRaw)) {
        websiteRaw = 'https://' + websiteRaw.replace(/^\/+/, '');
      }
      var payload = {
        title: title,
        email: (fd.get('email') || '').toString().trim() || undefined,
        phone: (fd.get('phone') || '').toString().trim() || undefined,
        website: websiteRaw || undefined,
        city: (fd.get('city') || '').toString().trim() || undefined,
        state: (fd.get('state') || '').toString().trim() || undefined,
        address: (fd.get('address') || '').toString().trim() || undefined,
        note: (fd.get('note') || '').toString().trim() || undefined,
        source: 'manual',
      };
      var oppBoard = document.getElementById('oppBoard');
      if (oppBoard) {
        payload.opportunityPipelineId = oppBoard.getAttribute('data-pipeline-id') || '';
        payload.opportunityStageId = oppBoard.getAttribute('data-first-stage-id') || '';
      }
      var pushPackageIds = selectedManualPushPackageIds();
      var pushMemberIds = selectedManualPushMemberIds();
      var pushCount = pushPackageIds.length + pushMemberIds.length;
      var btn = document.getElementById('manualLeadSubmit');
      if (btn) { btn.disabled = true; btn.textContent = pushCount ? 'Saving & sending…' : 'Saving…'; }
      if (pushMemberIds.length && !payload.phone && !payload.email) {
        if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
        if (mlErr) {
          mlErr.textContent = 'Add a phone or email before sending a free referral to teammates.';
          mlErr.classList.remove('hidden');
        }
        return;
      }
      fetch('/leads/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (_ref) {
          var ok = _ref.ok;
          var data = _ref.j;
          if (!(ok && data && data.success)) {
            if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
            if (mlErr) {
              mlErr.textContent = (data && data.error) ? data.error : 'Could not save lead.';
              mlErr.classList.remove('hidden');
            }
            return null;
          }
          if (!pushCount) return { data: data, pushed: null, teammatePushed: null };
          var leadPayload = {
            name: title,
            phone: payload.phone || null,
            email: payload.email || null,
            preview: payload.note || null,
            leadKey: data.key || null,
            city: payload.city || null,
            address: payload.address || null,
          };
          var packagePromise = pushPackageIds.length
            ? fetch('/appointments/appointment-packages/deliver-lead-bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(Object.assign({}, leadPayload, {
                  packageIds: pushPackageIds,
                  formName: 'Added from workspace',
                  source: 'agency',
                })),
              }).then(function (r2) { return readJsonReply(r2); })
            : Promise.resolve(null);
          var teammatePromise = pushMemberIds.length
            ? fetch('/appointments/appointment-packages/deliver-teammate-bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(Object.assign({}, leadPayload, {
                  memberIds: pushMemberIds,
                })),
              }).then(function (r3) { return readJsonReply(r3); })
            : Promise.resolve(null);
          return Promise.all([packagePromise, teammatePromise]).then(function (parts) {
            return { data: data, pushed: parts[0], teammatePushed: parts[1] };
          });
        })
        .then(function (result) {
          if (!result) return;
          if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
          var data = result.data;
          var pushed = result.pushed;
          var teammatePushed = result.teammatePushed;
          var packageFail = pushed && !(pushed.ok && pushed.j && pushed.j.success);
          var teammateFail = teammatePushed && !(teammatePushed.ok && teammatePushed.j && teammatePushed.j.success);
          if (packageFail || teammateFail) {
            var errMsg = (teammateFail && teammatePushed.j && teammatePushed.j.error)
              || (packageFail && pushed.j && pushed.j.error)
              || 'Could not send to teammates.';
            if (mlErr) {
              mlErr.textContent = 'Saved to pipeline, but send failed: ' + errMsg;
              mlErr.classList.remove('hidden');
            }
            return;
          }
          closeManualLead();
          var pipelineId = (data && data.pipelineId) || (oppBoard && oppBoard.getAttribute('data-pipeline-id')) || '';
          var here = window.location.pathname || '';
          var stay = here.indexOf('/today') === 0 || here.indexOf('/opportunities') === 0;
          var nextPath = stay ? here : '/opportunities';
          var q = pipelineId ? ('?pipeline=' + encodeURIComponent(pipelineId)) : '';
          var sentCount = ((pushed && pushed.j && pushed.j.count) || 0) + ((teammatePushed && teammatePushed.j && teammatePushed.j.count) || 0);
          if (sentCount) {
            q += (q ? '&' : '?') + 'pushed=' + encodeURIComponent(String(sentCount));
          }
          window.location.href = nextPath + q;
        })
        .catch(function () {
          if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
          if (mlErr) {
            mlErr.textContent = 'Network error. Try again.';
            mlErr.classList.remove('hidden');
          }
        });
    });
  }

  // Tab switching
  var mlTabSingle = document.getElementById('manualLeadTabSingle');
  var mlTabUpload = document.getElementById('manualLeadTabUpload');
  var mlSingleTab = document.getElementById('manualLeadSingleTab');
  var mlUploadTab = document.getElementById('manualLeadUploadTab');
  var mlSubtitle = document.getElementById('manualLeadSubtitle');

  function switchManualLeadTab(tab) {
    var isUpload = (tab === 'upload');
    [mlSingleTab, mlUploadTab].forEach(function (el) { if (el) el.classList.add('hidden'); });
    if (isUpload && mlUploadTab) mlUploadTab.classList.remove('hidden');
    if (!isUpload && mlSingleTab) mlSingleTab.classList.remove('hidden');
    if (mlTabSingle) {
      mlTabSingle.classList.toggle('bg-white', !isUpload);
      mlTabSingle.classList.toggle('dark:bg-slate-900', !isUpload);
      mlTabSingle.classList.toggle('shadow-sm', !isUpload);
      mlTabSingle.classList.toggle('text-brand-dark', !isUpload);
      mlTabSingle.classList.toggle('dark:text-white', !isUpload);
      mlTabSingle.classList.toggle('text-brand-muted', isUpload);
      mlTabSingle.classList.toggle('dark:text-slate-400', isUpload);
      mlTabSingle.setAttribute('aria-selected', isUpload ? 'false' : 'true');
    }
    if (mlTabUpload) {
      mlTabUpload.classList.toggle('bg-white', isUpload);
      mlTabUpload.classList.toggle('dark:bg-slate-900', isUpload);
      mlTabUpload.classList.toggle('shadow-sm', isUpload);
      mlTabUpload.classList.toggle('text-brand-dark', isUpload);
      mlTabUpload.classList.toggle('dark:text-white', isUpload);
      mlTabUpload.classList.toggle('text-brand-muted', !isUpload);
      mlTabUpload.classList.toggle('dark:text-slate-400', !isUpload);
      mlTabUpload.setAttribute('aria-selected', isUpload ? 'true' : 'false');
    }
    if (mlSubtitle) {
      mlSubtitle.textContent = isUpload
        ? 'Drop a CSV or Excel file with business names, phones, emails, and addresses.'
        : 'For referrals, events, or anyone you met offline — same pipeline as scraped leads.';
    }
    if (mlErr) { mlErr.classList.add('hidden'); mlErr.textContent = ''; }
    var mlUploadErr = document.getElementById('manualLeadUploadError');
    if (mlUploadErr) { mlUploadErr.classList.add('hidden'); mlUploadErr.textContent = ''; }
  }

  if (mlTabSingle) mlTabSingle.addEventListener('click', function () { switchManualLeadTab('single'); });
  if (mlTabUpload) mlTabUpload.addEventListener('click', function () { switchManualLeadTab('upload'); });

  // Upload file input handling
  var mlFileInput = document.getElementById('manualLeadFileInput');
  var mlFileName = document.getElementById('manualLeadFileName');
  var mlUploadSubmit = document.getElementById('manualLeadUploadSubmit');
  var mlUploadForm = document.getElementById('manualLeadUploadForm');

  if (mlFileInput && mlUploadSubmit) {
    mlFileInput.addEventListener('change', function () {
      var file = mlFileInput.files && mlFileInput.files[0];
      if (file) {
        if (mlFileName) { mlFileName.textContent = file.name; mlFileName.classList.remove('hidden'); }
        mlUploadSubmit.disabled = false;
        mlUploadSubmit.classList.remove('bg-brand-yellow/40', 'text-slate-400', 'dark:text-slate-600', 'cursor-not-allowed');
        mlUploadSubmit.classList.add('bg-brand-yellow', 'text-slate-900', 'cursor-pointer', 'hover:brightness-105');
        mlUploadSubmit.style.pointerEvents = 'auto';
      } else {
        if (mlFileName) { mlFileName.textContent = ''; mlFileName.classList.add('hidden'); }
        mlUploadSubmit.disabled = true;
        mlUploadSubmit.classList.add('bg-brand-yellow/40', 'text-slate-400', 'dark:text-slate-600', 'cursor-not-allowed');
        mlUploadSubmit.classList.remove('bg-brand-yellow', 'text-slate-900', 'cursor-pointer', 'hover:brightness-105');
        mlUploadSubmit.style.pointerEvents = 'none';
      }
    });
  }

  if (mlUploadForm) {
    var mlUploadIcon = document.getElementById('manualLeadUploadIcon');
    var mlUploadSpinner = document.getElementById('manualLeadUploadSpinner');
    var mlUploadLoadingLabel = document.getElementById('manualLeadUploadLoadingLabel');
    var mlUploadIdleCopy = document.getElementById('manualLeadUploadIdleCopy');
    var mlUploadChooseLabel = document.getElementById('manualLeadUploadChooseLabel');

    function setManualLeadUploadLoading(isLoading) {
      if (mlUploadIcon) mlUploadIcon.classList.toggle('hidden', isLoading);
      if (mlUploadSpinner) mlUploadSpinner.classList.toggle('hidden', !isLoading);
      if (mlUploadLoadingLabel) mlUploadLoadingLabel.classList.toggle('hidden', !isLoading);
      if (mlUploadIdleCopy) mlUploadIdleCopy.classList.toggle('hidden', isLoading);
      if (mlUploadChooseLabel) mlUploadChooseLabel.classList.toggle('hidden', isLoading);
      if (mlFileName && isLoading) mlFileName.classList.add('hidden');
      if (mlFileInput) mlFileInput.disabled = isLoading;
    }

    mlUploadForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var file = mlFileInput && mlFileInput.files && mlFileInput.files[0];
      if (!file) return;
      var mlUploadErr = document.getElementById('manualLeadUploadError');
      if (mlUploadErr) { mlUploadErr.classList.add('hidden'); mlUploadErr.textContent = ''; }
      setManualLeadUploadLoading(true);
      if (mlUploadSubmit) { mlUploadSubmit.disabled = true; mlUploadSubmit.textContent = 'Importing…'; }
      var fd = new FormData();
      fd.append('csvfile', file);
      fetch('/leads/import', {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: fd,
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (_ref) {
          var ok = _ref.ok;
          var data = _ref.j;
          setManualLeadUploadLoading(false);
          if (mlUploadSubmit) { mlUploadSubmit.disabled = false; mlUploadSubmit.textContent = 'Upload & import'; }
          if (ok && data.success) {
            closeManualLead();
            window.location.href = '/prospecting?tab=pipeline&origin=csv&includeFoldered=1&source=all&imported=' + (data.imported || 0) + '&created=' + (data.created || 0) + '&updated=' + (data.updated || 0) + '&skipped=' + (data.skipped || 0) + '&failed=' + (data.failed || 0) + (data.realEstateImport ? '&realEstate=1' : '');
            return;
          }
          if (mlFileName && file) {
            mlFileName.textContent = file.name;
            mlFileName.classList.remove('hidden');
          }
          if (mlUploadErr) {
            mlUploadErr.textContent = (data && data.error) ? data.error : 'Import failed. Check file format.';
            mlUploadErr.classList.remove('hidden');
          }
        })
        .catch(function () {
          setManualLeadUploadLoading(false);
          if (mlUploadSubmit) { mlUploadSubmit.disabled = false; mlUploadSubmit.textContent = 'Upload & import'; }
          if (mlFileName && file) {
            mlFileName.textContent = file.name;
            mlFileName.classList.remove('hidden');
          }
          if (mlUploadErr) {
            mlUploadErr.textContent = 'Network error. Try again.';
            mlUploadErr.classList.remove('hidden');
          }
        });
    });
  }

  // Wire up upload cancel
  var mlUploadCancel = document.getElementById('manualLeadUploadCancel');
  if (mlUploadCancel) mlUploadCancel.addEventListener('click', closeManualLead);

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !mlModal || mlModal.classList.contains('hidden')) return;
    closeManualLead();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var afm = document.getElementById('callRoutingWalkthroughModal');
    if (afm && !afm.classList.contains('hidden')) {
      if (typeof window.closeCallRoutingWalkthrough === 'function') window.closeCallRoutingWalkthrough();
      else if (typeof window.closeAgentFirstSetupWizard === 'function') window.closeAgentFirstSetupWizard();
      return;
    }
    if (spModal && !spModal.classList.contains('hidden')) closeSoftphone();
  });
  syncNavBarCallIndicator();
})();
