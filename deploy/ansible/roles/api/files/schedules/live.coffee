# Production's live schedules, from api_config's live/api/server/src/schedule.coffee. site.yml copies this into
# a release's server/src when api_schedules is on.

#P.src.crossref.changes._schedule = '0 1 * * *'
#P.src.oadoi.changes._schedule = '0 3 * * *'
#P.src.openalex.changes._schedule = '0 4 * * *'

P.src.doaj.journals.load._schedule = '30 4 * * 1'

#P.src.pubmed.availabilities._schedule = '45 4 * * *'
P.src.pubmed.changes._schedule = '55 5 * * *'

P.permissions.journals._schedule = '0 5 * * *'
P.permissions.publishers._schedule = '10 5 * * *'
P.permissions.affiliations._schedule = '15 5 * * *'

P.report.emails._schedule = '0 18 * * *'

P.report._doqueue._schedule = 'loop'
#P.report._dochangesqueue._schedule = 'loop'
P.report._doreversequeue._schedule = 'loop'
#P.report._domidqueue._schedule = 'loop'
#P.report._domidreversequeue._schedule = 'loop'

P.report.orgs.supplements.load._schedule = '0 */6 * * *'

P.report.suggestify._schedule = '0 18 * * 6'

P.report.works.queries._schedule = '0 21 * * *'
#P.report.works.load.mains._schedule = '0 23 * * *'
#P.report.works.changes._schedule = '15 19 * * *'
