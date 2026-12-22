/* 评点离线演示：拦截 /api 请求，回放真实运行产物，不调用任何模型 */
(function () {
  'use strict';

  var JOB_ID = '20261223-071659-085';
  var TOTAL = 20;
  var STEPS = [3, 7, 11, 15, 18];
  var realFetch = window.fetch.bind(window);
  var polls = 0;
  var cache = {};

  function load(name) {
    if (!cache[name]) {
      var url = new URL('./data/' + name, window.location.href);
      cache[name] = realFetch(url).then(function (res) {
        if (!res.ok) throw new Error('演示数据加载失败（' + name + '）');
        return res.text();
      });
    }
    return cache[name];
  }

  function ok(data) {
    return new Response(JSON.stringify({ code: 0, data: data, msg: 'ok' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }

  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/') !== 0) return realFetch(input, init);

    if (url === '/api/analyze' && init && String(init.method).toUpperCase() === 'POST') {
      polls = 0;
      return Promise.resolve(ok({ jobId: JOB_ID, total: TOTAL }));
    }
    if (/^\/api\/jobs\/[^/]+\/report$/.test(url)) {
      return load('report.json').then(function (text) { return ok(JSON.parse(text)); });
    }
    if (/^\/api\/jobs\/[^/]+\/export\?format=csv$/.test(url)) {
      return load('labels.csv').then(function (text) {
        return ok({ filename: 'demo-' + JOB_ID + '-labels.csv', content: text });
      });
    }
    if (/^\/api\/jobs\/[^/]+\/export\?format=md$/.test(url)) {
      return load('report.md').then(function (text) {
        return ok({ filename: 'demo-' + JOB_ID + '-report.md', content: text });
      });
    }
    if (/^\/api\/jobs\/[^/]+$/.test(url)) {
      polls += 1;
      if (polls <= STEPS.length) {
        return Promise.resolve(ok({ jobId: JOB_ID, status: 'running', processed: STEPS[polls - 1], total: TOTAL, error: null }));
      }
      return Promise.resolve(ok({ jobId: JOB_ID, status: 'done', processed: TOTAL, total: TOTAL, error: null }));
    }
    return Promise.resolve(ok(null));
  };

  document.addEventListener('DOMContentLoaded', function () {
    var submit = document.getElementById('submit-btn');
    if (submit) submit.disabled = false;
  });
})();
