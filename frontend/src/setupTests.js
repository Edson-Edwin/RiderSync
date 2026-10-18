import '@testing-library/jest-dom';

// Happy DOM's partial WAAPI rejects finished animations during normal cleanup.
// Let Motion use its JS path here; real animation behavior is covered in browsers.
delete Element.prototype.animate;
