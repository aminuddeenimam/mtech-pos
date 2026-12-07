// apply the saved theme before anything paints
(function () { var t = localStorage.getItem('mtech_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); document.documentElement.dataset.theme = t; })();
