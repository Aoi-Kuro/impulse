// This course's values, for the Pages Functions in ../functions/.
export interface Course {
  supabaseUrl: string;
  publishableKey: string;
  shareTitle: string;   // "Impulse Practice App"
  description: string;  // the site's own og:description
}
// minify.py --deploy replaces the "null" string with this course's values,
// from js/core/course-config.js for the course in index.html's <head data-course>.
export const COURSE: Course | null = JSON.parse("null");
