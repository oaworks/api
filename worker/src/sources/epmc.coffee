

# Europe PMC client
# https://europepmc.org/RestfulWebService
# https://www.ebi.ac.uk/europepmc/webservices/rest/search/
# https://europepmc.org/Help#fieldsearch

# EBI rate limit appears to be 10r/s and 500/min. So 8r/s would do.
# https://groups.google.com/a/ebi.ac.uk/g/epmc-webservices/c/x3PLL09mels/m/0CNRHdbfAwAJ

# GET https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=DOI:10.1007/bf00197367&resulttype=core&format=json
# default page is 1 and default pageSize is 25
# resulttype lite is smaller, lacks so much metadata, no mesh, terms, etc
# open_access:y added to query will return only open access articles, and they will have fulltext xml available at a link like the following:
# https://www.ebi.ac.uk/europepmc/webservices/rest/PMC3257301/fullTextXML
# can also use HAS_PDF:y to get back ones where we should expect to be able to get a pdf, but it is not clear if those are OA and available via eupmc
# can ensure a DOI is available using HAS_DOI
# can search publication date via FIRST_PDATE:1995-02-01 or FIRST_PDATE:[2000-10-14 TO 2010-11-15] to get range

# A source named in the src_cache_only setting (e.g. ["epmc"]) answers only from what we already hold. Each remote call it
# would have made is skipped, and logged at info, so a skipped call reads as "used the cache", never as "not found" or failed.
_srcIsCacheOnly = (source) -> source in [].concat(S.src_cache_only ? [])

_srcCacheOnly = (source, call, ident) ->
  return false if not _srcIsCacheOnly source
  logger.info {
    'event.name': 'oaworks.api.src.skipped'
    'oaworks.api.src.source': source
    'oaworks.api.src.call': call
    'oaworks.api.src.ident': (ident if typeof ident is 'string' and ident.length < 200)
    'oaworks.api.src.skip_reason': 'cache_only'
  }, 'source call skipped, cache only'
  return true

P.src.epmc = _index: true, _prefix: false, _key: 'id' # id will be the pubmed ID from the looks of it
P.src.epmc.notinepmc = _index: true, _prefix: false, _key: 'id', _hide: true # keep track of ones we already looked up

# Damping (IE-102): with the epmc_damp setting (e.g. {light: 7, heavy: 28}), a lookup asks Europe PMC only when the work is due:
# never checked, or checked more than N days ago (backstop), or today is its slot day (epochDay mod N is hash(ident) mod N) and it
# was not already checked today. Light (N = light) is "not in Europe PMC" or "no full text" under 3 years old or of unknown year;
# heavy is everything else. An explicit refresh of true ("fetch everything") always asks. No epmc_damp setting: today's rules.
# Each decision is logged at info as oaworks.api.src.epmc.damp, saying which record and why.
_EPMC_DAY = 86400000
_epmcDamp = -> S.epmc_damp if S.epmc_damp?.light and S.epmc_damp?.heavy
_epmcCheckedToday = (checkedAt) -> checkedAt? and Math.floor(checkedAt / _EPMC_DAY) is Math.floor(Date.now() / _EPMC_DAY)
_epmcDaysAgo = (checkedAt) -> if checkedAt? then Math.floor((Date.now() - checkedAt) / _EPMC_DAY) else null

_epmcAge = (year, ly) ->
  yr = parseInt(((year ? '') + '').split('-')[0])
  return 'unknown' if isNaN(yr) or (yr + '').length isnt 4
  return if yr < ly then '3plus' else 'under3'

_epmcSlot = (ident, n) -> parseInt(crypto.createHash('sha1').update((ident + '').toLowerCase()).digest('hex').slice(0, 8), 16) % n

# A record we hold with no checkedAt (saved before damping): on its slot day it is asked; otherwise it is given its last slot
# day as checkedAt (with checkedStamped: true, cleared by the first real check), and saved, so from then on it is an ordinary dated record whose backstop falls due. Each record's clock
# starts when we first meet it, so the first checks spread over N days, with no day when they all fall due together.
_epmcLastSlotDay = (ident, n) ->
  today = Math.floor Date.now() / _EPMC_DAY
  return (today - (today - _epmcSlot(ident, n)) %% n) * _EPMC_DAY

_epmcDue = (ident, n, checkedAt, everything) ->
  return [true, 'everything'] if everything
  return [true, 'never_checked'] if not checkedAt?
  return [true, 'backstop'] if Date.now() - checkedAt > n * _EPMC_DAY
  return [false, 'checked_today'] if _epmcCheckedToday checkedAt
  return if Math.floor(Date.now() / _EPMC_DAY) % n is _epmcSlot(ident, n) then [true, 'slot_day'] else [false, 'not_slot_day']

_epmcDampLog = (call, ident, fields) ->
  attrs = 'event.name': 'oaworks.api.src.epmc.damp', 'oaworks.api.src.source': 'epmc', 'oaworks.api.src.call': call, 'oaworks.api.src.ident': (ident if typeof ident is 'string' and ident.length < 200)
  attrs['oaworks.api.src.epmc.' + k] = v for k, v of fields
  logger.info attrs, 'europe pmc lookup ' + fields.outcome

# Decide a doi or pmc lookup under damping. held: the src_epmc record we hold; ne: the notinepmc record.
# Returns [ask, stamp]: ask is true to ask Europe PMC; stamp is a checkedAt to save on an undated held or notinepmc record.
_epmcDecide = (call, ident, held, ne, year, ly, everything) ->
  damp = _epmcDamp()
  state = if held then (if held.inEPMC is 'Y' then 'fulltext' else 'no_fulltext') else if ne then 'not_in_epmc' else 'never_seen'
  year ?= (if held then held.pubYear ? held.journalInfo?.yearOfPublication ? held.firstPublicationDate else ne?.year)
  age = _epmcAge year, ly
  cls = if state is 'fulltext' or age is '3plus' then 'heavy' else 'light'
  checkedAt = (held ? ne)?.checkedAt
  checkedFrom = if not checkedAt? then 'none' else if (held ? ne).checkedStamped then 'stamped' else 'record'
  if not checkedAt? and (held or ne) and not everything
    last = _epmcLastSlotDay ident, damp[cls]
    if last < Math.floor(Date.now() / _EPMC_DAY) * _EPMC_DAY # today is not its slot day: date it, don't ask
      checkedAt = stamp = last
      checkedFrom = 'stamped_now'
  [due, reason] = if checkedFrom is 'none' and (held or ne) and not everything then [true, 'slot_day'] else _epmcDue ident, damp[cls], checkedAt, everything
  _epmcDampLog call, ident, state: state, age: age, damp: cls, damp_days: damp[cls], outcome: (if due then 'retrieved' else 'dampened'), reason: reason, checked_days_ago: _epmcDaysAgo(checkedAt), checked_from: checkedFrom
  return [due, stamp]

P.src.epmc.search = (qrystr, from, size) ->
  qrystr ?= @params.search ? @params.epmc ? @params.doi ? ''
  qrystr = 'DOI:' + qrystr if qrystr.startsWith('10.') and not qrystr.includes(' ') and qrystr.split('/').length >= 2
  qrystr = 'PMCID:PMC' + qrystr.toLowerCase().replace('pmc','') if typeof qrystr is 'string' and not qrystr.startsWith('PMCID:') and qrystr.toLowerCase().startsWith('pmc') and not qrystr.includes ' '
  qrystr = 'PMCID:PMC' + qrystr if typeof qrystr is 'number'
  ret = {}
  return ret if _srcCacheOnly 'epmc', 'search', qrystr
  try
    res = await @src.epmc.search._fetch qrystr, from, size
    ret.total = res.hitCount
    ret.data = res.resultList?.result ? []
    ret.cursor = res.nextCursorMark
  if ret.data?.length
    now = Date.now()
    for r in ret.data # when we last asked Europe PMC about it, for damping; a real check, so not a stamped date
      r.checkedAt = now
      r.checkedStamped = false if _epmcDamp()
    @waitUntil @src.epmc ret.data
  return ret

P.src.epmc.search._fetch = (query, cursor, size) ->
  # removed sort_date:y from query due to https://github.com/oaworks/discussion/issues/3738#issuecomment-4134013512
  url = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=' + query + '&resulttype=core&format=json'
  url += '&pageSize=' + size if size? # can handle 1000, have not tried more, docs do not say
  url += '&cursorMark=' + cursor if cursor?
  return @fetch url, rate: ['ebi', 8]

P.src.epmc.doi = (ident, refresh, year) ->
  refresh ?= @refresh if not ident
  ident ?= @params.doi
  if ident and ident.startsWith('10.') and ident.split('/').length >= 2 and ident.split(' ').length is 1
    exists = await @src.epmc 'doi:"' + ident + '"'
    ly = parseInt((await @date()).split('-')[0]) - 3 # don't check again if already more than 3 years old, it is unlikely to change or turn up
    if exists?.hits?.total and (rt = exists.hits.hits[0]._source)
      return rt if _srcIsCacheOnly('epmc') # cache only: what we hold is the answer, whatever its age
      if not _epmcDamp()
        yr = ((rt.pubYear ? rt.journalInfo.yearOfPublication ? rt.firstPublicationDate ? '') + '').split('-')[0]
        if typeof yr is 'string' and yr.length is 4 and parseInt(yr) <= ly
          return rt
    if _epmcDamp()
      ne = await @src.epmc.notinepmc(ident) if not rt
      [ask, stamp] = _epmcDecide 'doi', ident, rt, ne, year, ly, refresh is true
      if stamp?
        if rt then @waitUntil(@src.epmc rt.id, Object.assign(rt, checkedAt: stamp, checkedStamped: true)) else @waitUntil(@src.epmc.notinepmc Object.assign(ne, checkedAt: stamp, checkedStamped: true))
      return (rt ? undefined) if not ask
    if not _epmcDamp() and not refresh and (ne = await @src.epmc.notinepmc ident) and (ne.year ? ly) < ly and Date.now() - (ne.checkedAt ? 0) < 2419200000
      return
    else
      res = await @src.epmc.search 'DOI:' + ident
      if res.total
        if not res.data[0].doi
          res.data[0].doi = ident
          @waitUntil @src.epmc res.data[0]
        return res.data[0]
      else if res.total? # because on 21/08/2025 the whole API disappeared - we don't want to record that as not being in
        await @src.epmc.notinepmc id: ident.replace(/\//g, '_'), doi: ident, year: year, checkedAt: Date.now(), checkedStamped: (false if _epmcDamp())
        @waitUntil(@src.epmc rt.id, Object.assign(rt, checkedAt: Date.now(), checkedStamped: false)) if rt and _epmcDamp() # we held it, so date the check there too
  return

P.src.epmc.pmc = (ident, refresh, year) ->
  refresh ?= @refresh if not ident
  ident ?= @params.pmc ? @params.pmcid
  if ident
    ident = ident.toLowerCase().replace('pmc', '') if typeof ident is 'string'
    if ident and (typeof ident is 'number' or (typeof parseInt(ident) is 'number' and ident.split('.').length is 1 and ident.split(' ').length is 1))
      ident = 'PMC' + ident
      exists = await @src.epmc 'pmcid:"' + ident + '"'
      ly = parseInt((await @date()).split('-')[0]) - 3 # don't check again if already more than 3 years old, it is unlikely to change or turn up
      if exists?.hits?.total and (rt = exists.hits.hits[0]._source)
        return rt if _srcIsCacheOnly('epmc') # cache only: what we hold is the answer, whatever its age
        if not _epmcDamp()
          yr = ((rt.pubYear ? rt.journalInfo.yearOfPublication ? rt.firstPublicationDate ? '') + '').split('-')[0]
          if typeof yr is 'string' and yr.length is 4 and parseInt(yr) <= ly
            return rt
      if _epmcDamp()
        ne = await @src.epmc.notinepmc(ident) if not rt
        [ask, stamp] = _epmcDecide 'pmc', ident, rt, ne, year, ly, refresh is true
        if stamp?
          if rt then @waitUntil(@src.epmc rt.id, Object.assign(rt, checkedAt: stamp, checkedStamped: true)) else @waitUntil(@src.epmc.notinepmc Object.assign(ne, checkedAt: stamp, checkedStamped: true))
        return (rt ? undefined) if not ask
      if not _epmcDamp() and not refresh and (ne = await @src.epmc.notinepmc ident) and (ne.year ? ly) < ly and Date.now() - (ne.checkedAt ? 0) < 2419200000 # don't check again within 28 days
        return
      else
        res = await @src.epmc.search 'PMCID:' + ident
        if res.total
          return res.data[0]
        else if res.total? # because on 21/08/2025 the whole API disappeared - we don't want to record that as not being in
          await @src.epmc.notinepmc id: ident, pmcid: ident, year: year, checkedAt: Date.now(), checkedStamped: (false if _epmcDamp())
          @waitUntil(@src.epmc rt.id, Object.assign(rt, checkedAt: Date.now(), checkedStamped: false)) if rt and _epmcDamp() # we held it, so date the check there too
  return

P.src.epmc.licence = (pmcid, rec, fulltext, refresh) ->
  refresh ?= @refresh if not pmcid
  pmcid ?= @params.licence ? @params.pmcid ? @params.epmc
  pmcid = 'PMC' + pmcid.toLowerCase().replace('pmc','') if pmcid
  if pmcid and not rec?
    rec = await @src.epmc.pmc pmcid, refresh
  refresh = _epmcCheckedToday(rec?.checkedAt) if _epmcDamp() # damping: work the licence out again only when the record was asked about today
  if rec or fulltext
    if rec?.calculated_licence? and not refresh
      return if rec.calculated_licence.licence is 'not found' then undefined else rec.calculated_licence
    else
      pmcid ?= rec?.pmcid
      if rec?.license and typeof rec.license is 'string'
        lics = licence: rec.license, source:'epmc_api'
        lics.licence = lics.licence.replace(/ /g,'-') if lics.licence.startsWith 'cc'
      else
        if not fulltext and pmcid
          fulltext = await @src.epmc.xml pmcid, rec, refresh
        if not lics?.licence? and typeof fulltext is 'string' and fulltext.includes '<permissions>'
          lics = licence: 'non-standard-licence', source: 'epmc_xml_permissions'
        # cache only, and no full text held: we didn't look, so don't record the licence as not found
        return if not lics?.licence? and typeof fulltext isnt 'string' and _srcIsCacheOnly('epmc')
  
    if lics?.licence?
      rec.calculated_licence = lics
      await @src.epmc rec.id, rec
      return lics
    else
      rec.calculated_licence = licence: 'not found'
      await @src.epmc rec.id, rec

  return

_last_ncbi = Date.now()
_ncbi_running = 0
P.src.epmc.xml = (pmcid, rec, refresh) ->
  pmcid ?= @params.xml ? @params.pmcid ? @params.epmc
  pmcid = 'PMC' + pmcid.toLowerCase().replace('pmc','') if pmcid
  refresh ?= @refresh
  if pmcid and _epmcDamp() and not _srcIsCacheOnly('epmc')
    # damping: the saved file first; fetch only when there is none and the record was asked about today (its lookup was due)
    try
      ft = (await fs.readFile @S.directory + '/epmc/fulltext/' + pmcid + '.xml').toString()
      _epmcDampLog 'xml', pmcid, state: 'fulltext', outcome: 'file', reason: 'file_held', checked_days_ago: _epmcDaysAgo rec?.checkedAt
      return ft
    if not _epmcCheckedToday rec?.checkedAt
      _epmcDampLog 'xml', pmcid, state: 'fulltext', outcome: 'dampened', reason: 'not_checked_today', checked_days_ago: _epmcDaysAgo rec?.checkedAt
      return
    _epmcDampLog 'xml', pmcid, state: 'fulltext', outcome: 'retrieved', reason: 'checked_today', checked_days_ago: 0
    refresh = true # no file held: fetch below
  if pmcid
    if not refresh or _srcIsCacheOnly('epmc') # cache only reads the saved file even on a refresh
      try
        ft = await fs.readFile @S.directory + '/epmc/fulltext/' + pmcid + '.xml'
        return ft.toString()

    return if _srcCacheOnly 'epmc', 'xml', pmcid # the NCBI fallback below is part of this path, so it is skipped too
    if rec?
      ft = await @src.epmc.xml._fetchFromEbi pmcid
    if typeof ft isnt 'string' or not ft.length
      ft = await @src.epmc.xml._fetchFromNcbi pmcid

    if typeof ft is 'string' and ft.length
      try await fs.writeFile @S.directory + '/epmc/fulltext/' + pmcid + '.xml', ft
      return ft

  return

P.src.epmc.xml._fetchFromEbi = (pmcid) ->
  return @fetch 'https://www.ebi.ac.uk/europepmc/webservices/rest/' + pmcid + '/fullTextXML', rate: ['ebi', 8]

P.src.epmc.xml._fetchFromNcbi = (pmcid) ->
  return @fetch 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=' + pmcid, rate: ['ncbi', 3]



P.src.epmc.submitted = (pmcid, rec, refresh) ->
  pmcid ?= @params.submitted ? @params.pmc ? @params.pmcid ? @params.PMC ? @params.PMCID
  refresh ?= @refresh
  if pmcid
    pmcid = 'PMC' + (pmcid + '').toLowerCase().replace('pmc', '')
    try
      if ft = await @src.epmc.xml pmcid, rec, refresh
        ft = ft.split('<article-meta')[1].split('/article-meta')[0].split('date-type="received"')[1].split('</date')[0]
        if ft.includes '<year'
          yt = ft.split('<year')[1].split('</year>')[0].split('>').pop()
          try
            yt += '-' + ft.split('<month')[1].split('</month>')[0].split('>').pop()
          catch
            yt += '-01'
          try
            yt += '-' + ft.split('<day')[1].split('</day>')[0].split('>').pop()
          catch
            yt += '-01'
          ft = yt
        else if ft.includes '<'
          ft = ft.replace('>', '').split('<')[0]
        else
          ft = ft.split('"')[1]
        ft = ft.replace('\n', '').trim()
        if ft
          if ft.length isnt 10
            nft = []
            nft.push(if ftp.length is 1 then '0' + ftp else ftp) for ftp in ft.split('T')[0].split '-'
            ft = nft.join '-'
          return ft
  return


P.src.epmc.statement = (pmcid, rec, refresh, verbose) ->
  pmcid ?= @params.statement ? @params.pmc ? @params.pmcid ? @params.PMC ? @params.PMCID
  if pmcid and pmcid.startsWith '10.'
    rec ?= await @src.epmc.doi pmcid, refresh
    pmcid = undefined
  pmcid ?= rec?.pmcid
  refresh ?= @refresh
  verbose ?= @params.verbose
  pres = []
  posts = []
  splitted = []
  tags = []
  statements = []
  if pmcid and pmcid.toLowerCase().startsWith 'pmc'
    pmcid = 'PMC' + (pmcid + '').toLowerCase().replace('pmc', '')
    if ft = await @src.epmc.xml pmcid, rec, refresh
      ft = (ft.split('<ref-list')[0] + ft.split('/ref-list>').pop())
      sstr = ''
      for split in ['"data', '>Data', '>Research data', '>Availab', '>data', '>Code', '>code']
        try
          if ft.includes split
            splitted.push split
            splits = ft.split split
            pre = splits.shift()
            while pre and part = splits.shift()
              pres.push pre.slice -1000
              tag = pre.split('<').pop().split('>')[0].split(' ')[0].replace('/', '')
              tag = pre.split('</' + tag + '>').pop().split('><' + tag)[0].split('<').pop().split('>')[0].split(' ')[0].replace('/', '') if not split.startsWith('"') and pre.endsWith '><' + tag
              post = (if split.startsWith('"') then part.split(/\>(.*)/s)[1] else if part.startsWith('il') or part.startsWith('l') then 'Availab' else if split.startsWith('>Research data') then 'Research data' else 'Data') + part
              posts.push post.slice 0, 1000
              if post.includes('</' + tag + '>') and post.indexOf('</' + tag + '>') < 40
                try
                  ps = pre.split '<'
                  nt = ps[ps.length-2].split('>')[0].split(' ')[0]
                  tag = nt if not nt.startsWith '/'
              tags.push tag
              psls = pre.split('<' + tag)
              if psls.includes '\n '
                splitter = '\n' + (psls.slice(0, psls.length-1)).pop().split('\n').pop() + '</' + tag + '>'
              else
                splitter = '</' + tag + '>'
              if post.split('</' + tag + '>')[0].includes '\n'
                while not post.includes(splitter) and splits.length
                  post += (if split.startsWith('>') then '>' else '') + (if splits[0].startsWith('il') or splits[0].startsWith('l') then 'Availab' else 'Data') +  splits.shift()
              post = post.split(splitter)[0]
              post = post.replace('</title>', '|TTT|').replace(/\n/g, ' ').replace(/\s+/g, ' ').replace /(<([^>]+)>)/ig, ''
              ppl = (pres[pres.length-1].split(splitter).pop()+post).toLowerCase()
              if post.length > 20 and post.length < 3000 and (ppl.includes('availab') or ppl.includes('accessib') or ppl.includes('data shar') or ppl.includes('research data')) and (ppl.includes('data') or ppl.includes('code'))
                [ttl, post] = post.split '|TTT|'
                post ?= ttl
                clean = (await @decode post.trim()).replace(/"/g, '').replace(/\s+/g, ' ')
                clean = clean.replace('<title', '').replace('<p', '')
                clean = clean.trim()
                clo = clean.toLowerCase()
                ttlclo = ttl.toLowerCase() + clo
                if clean.length > 1 and (ttlclo.includes('data') or ttlclo.includes('code') or ttlclo.includes('availab') or ttlclo.includes('accessib')) and not sstr.includes clo
                  sstr += clo
                  statements.push clean
              pre = part
  if verbose
    return pmcid: pmcid, file: (@S.static?.url ? 'https://static.oa.works') + '/epmc/fulltext/' + pmcid + '.xml', pres: pres, posts: posts, splits: splitted, tags: tags, statements: statements, url: (if statements then await @src.epmc.statement.url(undefined, undefined, statements, refresh) else undefined)
  else
    return if statements.length then statements else undefined

P.src.epmc.statement.url = (pmcid, rec, statements, refresh) ->
  statements ?= await @src.epmc.statement pmcid, rec, refresh
  res = []
  _splurl = (das, s) =>
    daus = das.split(s)
    daus.shift()
    for dau in daus
      dau = s + dau.split(' ')[0]
      if dau.length > 10 and dau.includes '/'
        dau = dau.toLowerCase()
        dau = dau.split(')')[0].replace('(', '') if dau.includes(')') and (das.includes('(h') or das.includes('(10'))
        dau = dau.slice(0, -1) if dau.endsWith('.')
        dau = 'https://doi.org/' + dau if dau.startsWith '10.'
        res.push(dau) if dau not in res
  for d in (statements ? [])
    await _splurl(d, 'http') if d.includes 'http'
    await _splurl(d, '10.') if d.includes '10.'
  return if res.length then res else undefined



