/* Save to Concord: read what a paper's page says about itself, then open
   Research with it. The page is only read when you press the button, and
   nothing is saved until you say so in Research. Shared by the browser
   extension and the bookmark. */
function concordSave(origin) {
  var metas = Array.prototype.slice.call(document.getElementsByTagName('meta'));
  var all = function (names) {
    for (var n = 0; n < names.length; n++) {
      var got = metas.filter(function (m) { return (m.getAttribute('name') || m.getAttribute('property') || '').toLowerCase() === names[n]; }).map(function (m) { return (m.getAttribute('content') || '').trim(); }).filter(Boolean);
      if (got.length) return got;
    }
    return [];
  };
  var one = function () { return all(Array.prototype.slice.call(arguments))[0] || ''; };
  var tidyDoi = function (v) { var m = /10\.\d{4,9}\/[^\s"'<>?#]+/.exec(v || ''); return m ? m[0].replace(/[.,;)]+$/, '') : ''; };
  var here = location.href.split('#')[0];
  var doi = tidyDoi(one('citation_doi', 'prism.doi', 'bepress_citation_doi', 'dc.identifier.doi')) || tidyDoi(all(['dc.identifier']).join(' ')) || (/(^|\.)doi\.org$/.test(location.hostname) ? tidyDoi(decodeURIComponent(location.pathname)) : '');
  var arxiv = one('citation_arxiv_id') || (/(^|\.)arxiv\.org$/.test(location.hostname) && (/\/(?:abs|pdf|html)\/([\w.\/-]+?)(?:v\d+)?(?:\.pdf)?$/.exec(location.pathname) || [])[1]) || '';
  var first = one('citation_firstpage', 'prism.startingpage'), last = one('citation_lastpage', 'prism.endingpage');
  var paper = !!(doi || arxiv || one('citation_title', 'bepress_citation_title'));
  var year = (/\b(1[5-9]\d\d|20\d\d)\b/.exec(one('citation_publication_date', 'citation_date', 'citation_year', 'dc.date', 'dc.date.issued', 'prism.publicationdate', 'article:published_time')) || [])[1] || '';
  var facts = {
    doi: doi, arxiv: arxiv, title: (one('citation_title', 'bepress_citation_title', 'dc.title', 'og:title') || document.title || here).slice(0, 400),
    authors: all(['citation_author', 'bepress_citation_author', 'dc.creator', 'author']).slice(0, 60).join('; ').slice(0, 3000), year: year,
    journal: one('citation_journal_title', 'citation_conference_title', 'citation_book_title', 'prism.publicationname', 'og:site_name').slice(0, 200),
    volume: one('citation_volume', 'prism.volume').slice(0, 40), issue: one('citation_issue', 'prism.number').slice(0, 40), pages: first && last && first !== last ? first + '-' + last : first,
    abstract: paper ? one('citation_abstract', 'dc.description', 'description', 'og:description').slice(0, 2500) : '', url: here.slice(0, 500), type: paper ? 'article' : 'webpage'
  };
  var data = {}; Object.keys(facts).forEach(function (k) { if (facts[k]) data[k] = facts[k]; });
  return origin + '/lenses/research?save=1#' + encodeURIComponent(JSON.stringify(data));
}
