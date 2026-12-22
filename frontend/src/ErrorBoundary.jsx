import { Component } from 'react'
import { Link } from 'react-router-dom'

/**
 * The last safety net: if a page throws while rendering, show a short
 * message and a way back instead of a blank screen. (Without it React
 * removes the whole app from the page when one component crashes.)
 *
 * It has to be a class component: React only lets a class catch errors
 * from its children (through getDerivedStateFromError); function
 * components and hooks have no way to do it yet.
 *
 * resetKey: when it changes (App passes the location key, which is new
 * on every navigation), the error is forgotten and the children are
 * tried again, so the link below actually brings the page back.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, seenKey: props.resetKey }
  }

  // Called by React when a child throws while rendering. The new state
  // makes the next render show the message instead of the children.
  static getDerivedStateFromError() {
    return { hasError: true }
  }

  // Runs before every render: a new resetKey (the user went somewhere)
  // clears the error. Same idea as seenUrlSearch in VendorListPage.
  static getDerivedStateFromProps(props, state) {
    if (props.resetKey !== state.seenKey) return { hasError: false, seenKey: props.resetKey }
    return null
  }

  // Keep the details in the browser console for whoever is debugging.
  componentDidCatch(error) {
    console.error('Page crashed while rendering:', error)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="error-box" role="alert">
          <p>Something went wrong on this page.</p>
          <Link to="/vendors">Go to the vendor list</Link>
        </div>
      )
    }
    return this.props.children
  }
}
