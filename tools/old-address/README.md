# The old addresses

`phys161.netlify.app` and `phys162.netlify.app` lead to the same page of
impulsus.pages.dev and lumenus.pages.dev, with `?moved=1` added. The site then
shows the "We moved!" window (`js/core/moved.js`, `html/windows/moved.html`).
`sw.js` removes the old site from browsers that still keep it.

Each folder is one Netlify project. To change one:

    netlify deploy --prod --no-build --dir tools/old-address/phys161 --site <project id>

Never delete the projects: that would free the names for anyone. Netlify
renames a project to `…-parked-…` when a disabled one is enabled again; upload
first, then give it its name back.
